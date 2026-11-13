import 'server-only';

import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import type { DataSettings } from '../config/data-settings';
import {
  AccessStorageError, assertEmptyAccessEnvironment, assertPrivateAccessDirectory,
  assertPrivateAccessFile, hasAccessEnvironmentMarker, readAccessEnvironment,
  toAccessStorageError, type AccessEnvironment,
} from '../config/data-environment';
import { assertNoSymbolicLinks, resolveStoragePath } from '../storage/storage-paths';
import { DATABASE_BUSY_TIMEOUT_MS } from './database-connection';
import { copySnapshotPhotos, photoRoot } from '../passport/photo-files';
import { assertCompatibleApplicationSchema } from './application-migrations';

export interface AccessBackupResult {
  readonly backupPath: string;
  readonly manifestPath: string;
  readonly photoCount: number;
  readonly sha256: string;
  readonly schemaVersion: number;
  readonly datasetId: string | null;
  readonly restoreVerified: true;
}
function ensurePrivateDirectory(directory: string): void {
  assertNoSymbolicLinks(directory);
  try { fs.mkdirSync(directory, { mode: 0o700 }); }
  catch (error) {
    if (!(typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST')) throw error;
  }
  assertPrivateAccessDirectory(directory);
}
async function hashFile(filename: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(filename)) hash.update(chunk);
  return hash.digest('hex');
}
/** Finalize only our newly created copy; the live source keeps its WAL connection untouched. */
function finalizeSnapshot(filename: string): void {
  let sqlite: Database.Database | undefined;
  try {
    assertPrivateAccessFile(filename);
    sqlite = new Database(filename, { fileMustExist: true, timeout: DATABASE_BUSY_TIMEOUT_MS });
    sqlite.pragma('foreign_keys = ON');
    sqlite.pragma('trusted_schema = OFF');
    sqlite.pragma('synchronous = FULL');
    if (sqlite.pragma('journal_mode = DELETE', { simple: true }) !== 'delete') {
      throw new AccessStorageError('STORAGE_UNAVAILABLE');
    }
  } finally { sqlite?.close(); }
}
function verifySnapshot(filename: string, environment: AccessEnvironment | undefined): number {
  let sqlite: Database.Database | undefined;
  try {
    assertPrivateAccessFile(filename);
    sqlite = new Database(filename, { readonly: true, fileMustExist: true, timeout: DATABASE_BUSY_TIMEOUT_MS });
    sqlite.pragma('query_only = ON');
    sqlite.pragma('foreign_keys = ON');
    sqlite.pragma('trusted_schema = OFF');
    if (sqlite.pragma('integrity_check', { simple: true }) !== 'ok' || sqlite.prepare('PRAGMA foreign_key_check').all().length !== 0) {
      throw new AccessStorageError('STORAGE_UNAVAILABLE');
    }
    const version = sqlite.pragma('user_version', { simple: true });
    if (environment && version !== 0) assertCompatibleApplicationSchema(sqlite, environment);
    if (typeof version !== 'number' || ((!environment || version === 0) && (version !== 0
      || sqlite.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().length !== 0))) {
      throw new AccessStorageError('SCHEMA_INCOMPATIBLE');
    }
    return version;
  } finally { sqlite?.close(); }
}

/** SQLite online backup includes committed WAL. Only its closed snapshot is copied for restore verification. */
export async function backupAccessDatabase(settings: DataSettings): Promise<AccessBackupResult> {
  let source: Database.Database | undefined;
  let restoreRoot: string | undefined;
  try {
    let environment: AccessEnvironment | undefined;
    if (hasAccessEnvironmentMarker(settings)) environment = readAccessEnvironment(settings);
    else assertEmptyAccessEnvironment(settings, 'development');
    source = new Database(settings.databasePath, { readonly: true, fileMustExist: true, timeout: DATABASE_BUSY_TIMEOUT_MS });
    source.pragma('query_only = ON');
    source.pragma('foreign_keys = ON');
    source.pragma('trusted_schema = OFF');
    if (environment) {
      if (source.pragma('user_version', { simple: true }) === 0) {
        assertEmptyAccessEnvironment(settings, environment.environment);
      } else assertCompatibleApplicationSchema(source, environment);
    }
    if (source.pragma('quick_check(1)', { simple: true }) !== 'ok'
      || source.prepare('PRAGMA foreign_key_check').all().length !== 0) throw new AccessStorageError('STORAGE_UNAVAILABLE');
    const backupDirectory = resolveStoragePath(settings, 'Backups');
    ensurePrivateDirectory(backupDirectory);
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const basename = `studio-database-${timestamp}-${randomUUID()}.sqlite`;
    const backupPath = path.join(backupDirectory, basename);
    // Reserve a private, exclusive file before SQLite opens the destination.
    const descriptor = fs.openSync(backupPath, 'wx', 0o600);
    fs.closeSync(descriptor);
    await source.backup(backupPath);
    source.close(); source = undefined;
    finalizeSnapshot(backupPath);
    const schemaVersion = verifySnapshot(backupPath, environment);
    const sha256 = await hashFile(backupPath);
    const testParent = path.join(path.dirname(settings.applicationRoot), '.test-work');
    ensurePrivateDirectory(testParent);
    restoreRoot = fs.mkdtempSync(path.join(testParent, `access-restore-${environment?.datasetId ?? 'legacy'}-`));
    assertPrivateAccessDirectory(restoreRoot);
    const restoredPath = path.join(restoreRoot, 'restored.sqlite');
    fs.copyFileSync(backupPath, restoredPath, fs.constants.COPYFILE_EXCL);
    const restoredVersion = verifySnapshot(restoredPath, environment);
    if (restoredVersion !== schemaVersion || await hashFile(restoredPath) !== sha256) {
      throw new AccessStorageError('STORAGE_UNAVAILABLE');
    }
    const attachmentRoot = backupPath+'.photos';
    const photoCount = copySnapshotPhotos(backupPath, photoRoot(settings), attachmentRoot);
    if (copySnapshotPhotos(restoredPath, attachmentRoot, path.join(restoreRoot,'VisitPhotos')) !== photoCount) {
      throw new AccessStorageError('STORAGE_UNAVAILABLE');
    }
    const manifestPath = `${backupPath}.manifest.json`;
    const manifest = {
      formatVersion: schemaVersion >= 14 ? 2 : 1,
      ...(schemaVersion >= 14 ? {photos:{count:photoCount, folder:photoCount?basename+'.photos':null}} : {}),
      createdAt: new Date().toISOString(),
      datasetId: environment?.datasetId ?? null,
      environment: environment?.environment ?? 'development',
      schemaVersion,
      filename: basename,
      sha256,
      integrityVerified: true,
      foreignKeysVerified: true,
      restoreVerified: true,
    };
    const manifestDescriptor = fs.openSync(manifestPath, 'wx', 0o600);
    try { fs.writeFileSync(manifestDescriptor, `${JSON.stringify(manifest, null, 2)}\n`); fs.fsyncSync(manifestDescriptor); }
    finally { fs.closeSync(manifestDescriptor); }
    return { backupPath, manifestPath, photoCount, sha256, schemaVersion, datasetId: environment?.datasetId ?? null, restoreVerified: true };
  } catch (error) { throw toAccessStorageError(error); }
  finally {
    source?.close();
    // This is only our UUID-named verification copy, never the dataset or retained backup.
    if (restoreRoot) fs.rmSync(restoreRoot, { recursive: true, force: true });
  }
}

/** Application-wide backup; the legacy name remains for existing explicit CLI callers. */
export const backupApplicationDatabase = backupAccessDatabase;
