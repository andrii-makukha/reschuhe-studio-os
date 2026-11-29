import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import { retentionReview } from '@/passport/retention-review';
import type { BackupHealth, StorageHealth } from '@/reports/storage-health-contract';
import { berlinDate } from '@/shifts/berlin-calendar';
import { assertPrivateAccessFile, assertPrivateAccessDirectory } from '../config/data-environment';
import type { DataSettings } from '../config/data-settings';
import { assertDatabaseFile } from '../database/database-connection';
import { assertStorageAvailable } from '../storage/storage-service';
import { resolveStoragePath } from '../storage/storage-paths';

type Issue = NonNullable<BackupHealth['issue']>;
type Manifest = {verifiedAt: number; photoCount: number};
const backupName = /^((?:studio-database|staff-access)-(\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z)-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.sqlite)(?:\.manifest\.json)?$/;
const signature = Buffer.from('SQLite format 3\0');
const manifestLimit = 8192;

function missing(error: unknown) {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT';
}

function fromPrivateFile<T>(file: string, inspect: (fd: number, stats: fs.Stats) => T): T {
  assertPrivateAccessFile(file);
  const expected = fs.lstatSync(file);
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const opened = fs.fstatSync(fd);
    if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== expected.dev || opened.ino !== expected.ino ||
      opened.uid !== process.getuid?.() || (opened.mode & 0o777) !== 0o600) throw Error('UNSAFE_ENTRY');
    return inspect(fd, opened);
  } finally { fs.closeSync(fd); }
}

function readManifest(file: string, name: string, datasetId: string, now: number): Manifest | null {
  return fromPrivateFile(file, (fd, meta) => {
    if (meta.size < 2 || meta.size > manifestLimit) throw Error('INVALID_MANIFEST');
    const content = Buffer.alloc(meta.size);
    if (fs.readSync(fd, content, 0, content.length, 0) !== content.length) throw Error('INCOMPLETE_MANIFEST');
    const doc = JSON.parse(content.toString('utf8'));
    if (doc?.datasetId !== datasetId) {
      if (doc && (doc.datasetId === null || typeof doc.datasetId === 'string')) return null;
      throw Error('INVALID_MANIFEST');
    }
    const at = typeof doc.createdAt === 'string' ? Date.parse(doc.createdAt) : NaN;
    if (!Number.isFinite(at) || new Date(at).toISOString() !== doc.createdAt || at > now ||
      doc.filename !== name || !Number.isSafeInteger(doc.schemaVersion) || doc.schemaVersion < 0 ||
      doc.formatVersion !== (doc.schemaVersion >= 14 ? 2 : 1) ||
      !/^[a-f0-9]{64}$/.test(doc.sha256) || doc.restoreVerified !== true ||
      doc.integrityVerified !== true || doc.foreignKeysVerified !== true) throw Error('INVALID_MANIFEST');
    const photoCount = doc.formatVersion === 2 ? doc.photos?.count : 0;
    if (!Number.isSafeInteger(photoCount) || photoCount < 0 ||
        (doc.formatVersion === 2 && doc.photos.folder !== (photoCount > 0 ? name + '.photos' : null))) throw Error('INVALID_MANIFEST');
    return {verifiedAt: at, photoCount};
  });
}

/** Presence and header checks only. The authoritative content check ran at the recorded restore. */
function snapshotIssue(file: string, manifest: Manifest): Issue | null {
  try {
    const matches = fromPrivateFile(file, (fd, meta) => {
      const header = Buffer.alloc(100);
      if (fs.readSync(fd, header, 0, header.length, 0) !== header.length ||
          !header.subarray(0, signature.length).equals(signature)) return false;
      const size = header.readUInt16BE(16);
      const pageBytes = size === 1 ? 65536 : size;
      return pageBytes >= 512 && pageBytes <= 65536 && (pageBytes & (pageBytes - 1)) === 0 &&
        header.readUInt32BE(28) * pageBytes === meta.size && meta.mtimeMs < manifest.verifiedAt + 1000;
    });
    if (!matches) return 'changed';
    if (manifest.photoCount) assertPrivateAccessDirectory(file + '.photos');
    return null;
  } catch (error) { return missing(error) ? 'missing' : 'unreadable'; }
}

function readBackup(settings: DataSettings, datasetId: string, now: number): BackupHealth {
  const result: BackupHealth = {state:'unknown', lastVerifiedAt:null, detectedAt:null, issue:null,
    reviewIntervalDays:retentionReview.backupDays};
  const attention = (issue: Issue): BackupHealth => ({...result, state:'attention', issue, detectedAt:now});
  try {
    const folder = resolveStoragePath(settings,'Backups');
    try { assertPrivateAccessDirectory(folder); }
    catch (error) { if (missing(error)) return result; throw error; }
    const candidates = new Map<string, string>();
    for (const filename of fs.readdirSync(folder)) {
      const match = backupName.exec(filename);
      if (match) candidates.set(match[1]!, match[2]!);
    }
    // Inspect the newest snapshots first. A partially written or broken new copy must
    // remain visible even if an older verified one is available.
    const entries = [...candidates].sort((a,b) => b[1].localeCompare(a[1]) || b[0].localeCompare(a[0]));
    let issue: Issue | null = null;
    for (const [name] of entries.slice(0, 64)) {
      const file = path.join(/* turbopackIgnore: true */ folder, name);
      let manifest: Manifest | null;
      try { manifest = readManifest(file+'.manifest.json', name, datasetId, now); }
      catch (error) {
        issue ??= missing(error) ? 'unverified' : 'unreadable';
        continue;
      }
      if (!manifest) continue;
      result.lastVerifiedAt = manifest.verifiedAt;
      issue ??= snapshotIssue(file, manifest);
      if (issue) return attention(issue);
      const calendarDays = (Date.parse(berlinDate(now)) - Date.parse(berlinDate(manifest.verifiedAt))) / 86400000;
      result.state = calendarDays >= retentionReview.backupDays ? 'due' : 'verified';
      return result;
    }
    return issue ? attention(issue) : result;
  } catch { return attention('unreadable'); }
}

/** Called only after the report's DB read and manager authorisation have succeeded. */
export function readSystemStorage(settings: DataSettings, datasetId: string, now = Date.now()) {
  const storage: StorageHealth = {state:'available', checkedAt:now};
  try {
    assertStorageAvailable(settings);
    assertDatabaseFile(settings);
    assertPrivateAccessFile(settings.databasePath);
  } catch { storage.state = 'unavailable'; }
  return {storage, backup:readBackup(settings, datasetId, now)};
}
