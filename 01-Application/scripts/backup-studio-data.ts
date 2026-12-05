// npm run data:backup -- --copy-to <absolute folder outside the project>
// 1. The built-in backup (SQLite online backup, integrity, foreign keys, restore check, photo copy) writes
//    its set into <data root>/Backups, exactly as the upgrade commands do.
// 2. The set (snapshot, manifest, photos, dataset marker) is packed into one tar in the target folder.
// 3. The tar is opened again in a fresh folder and checked: sha256, integrity, schema version, photo files.
// Nothing in the live data is changed; no migration runs.
import nextEnvironment from '@next/env';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
nextEnvironment.loadEnvConfig(process.cwd());
const { getDataSettings } = await import('../src/server/config/data-settings');
const { backupApplicationDatabase } = await import('../src/server/database/access-backup');
const { copySnapshotPhotos } = await import('../src/server/passport/photo-files');
const Database = (await import('better-sqlite3')).default;

const fail = (code: string): never => { throw Object.assign(new Error(code), { code }); };
const sha256 = (file: string) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const within = (parent: string, child: string) => { const r = path.relative(parent, child); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };

function prepareTarget(): string {
  const args = process.argv.slice(2);
  if (args.length !== 2 || args[0] !== '--copy-to' || !path.isAbsolute(args[1]!)) fail('USAGE');
  const settings = getDataSettings();
  const target = path.resolve(args[1]!);
  if (within(path.dirname(settings.applicationRoot), target) || within(settings.dataRoot, target)) fail('TARGET_INSIDE_PROJECT');
  if (!fs.existsSync(path.dirname(target))) fail('TARGET_PARENT_MISSING');
  if (!fs.existsSync(target)) fs.mkdirSync(target, { mode: 0o700 });
  else if (!fs.statSync(target).isDirectory()) fail('TARGET_NOT_FOLDER');
  else if ((fs.statSync(target).mode & 0o077) !== 0) fail('TARGET_NOT_PRIVATE');
  return target;
}

let extract: string | undefined;
try {
  const target = prepareTarget();
  const settings = getDataSettings();
  const backup = await backupApplicationDatabase(settings);
  if (!backup.restoreVerified) fail('BACKUP_NOT_VERIFIED');
  const manifest = JSON.parse(fs.readFileSync(backup.manifestPath, 'utf8')) as { filename: string; sha256: string; schemaVersion: number; photos?: { count: number } };
  const backups = path.dirname(backup.backupPath);
  const members = [path.basename(backup.backupPath), path.basename(backup.manifestPath)];
  if (fs.existsSync(`${backup.backupPath}.photos`)) members.push(`${path.basename(backup.backupPath)}.photos`);
  const archive = path.join(target, `reschuhe-studio-${manifest.filename.replace(/^studio-database-|\.sqlite$/g, '')}-schema${manifest.schemaVersion}.tar`);
  execFileSync('/usr/bin/tar', ['-c', '-f', archive, '-C', backups, ...members, '-C', settings.dataRoot, '.studio-environment.json']);
  fs.chmodSync(archive, 0o600);
  const archiveHash = sha256(archive);
  fs.writeFileSync(`${archive}.sha256`, `${archiveHash}  ${path.basename(archive)}\n`, { mode: 0o600 });

  // Open the archive again, as a restore would.
  extract = fs.mkdtempSync(path.join(target, '.verify-'));
  execFileSync('/usr/bin/tar', ['-x', '-f', archive, '-C', extract]);
  const restored = path.join(extract, manifest.filename);
  if (sha256(restored) !== manifest.sha256) fail('ARCHIVE_HASH_MISMATCH');
  const sqlite = new Database(restored, { readonly: true, fileMustExist: true });
  let version: number;
  try {
    sqlite.pragma('query_only = ON');
    if (sqlite.pragma('integrity_check', { simple: true }) !== 'ok' || sqlite.prepare('PRAGMA foreign_key_check').all().length) fail('ARCHIVE_INTEGRITY');
    version = Number(sqlite.pragma('user_version', { simple: true }));
  } finally { sqlite.close(); }
  if (version !== manifest.schemaVersion) fail('ARCHIVE_SCHEMA_MISMATCH');
  const photos = copySnapshotPhotos(restored, path.join(extract, `${manifest.filename}.photos`), path.join(extract, 'VisitPhotos'));
  if (photos !== (manifest.photos?.count ?? 0)) fail('ARCHIVE_PHOTOS_MISMATCH');
  if (!fs.existsSync(path.join(extract, '.studio-environment.json'))) fail('ARCHIVE_MARKER_MISSING');
  console.info(`PASS backup ${path.basename(archive)}\n     folder ${target}\n     schema ${version}, photos ${photos}, archive sha256 ${archiveHash}\n     opened again: sha256, integrity, foreign keys, schema and photo files match`);
} catch (error) {
  const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : 'BACKUP_FAILED';
  console.error(`${code}: the copy is not confirmed. Live data was not changed.`);
  process.exitCode = 1;
} finally {
  if (extract) fs.rmSync(extract, { recursive: true, force: true }); // only our verification folder
}
