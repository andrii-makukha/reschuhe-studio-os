import 'server-only';

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import Database from 'better-sqlite3';
import type { DataSettings } from './data-settings';
import { isWithin } from './data-settings';
import { assertNoSymbolicLinks, assertSafeDataSettings, resolveStoragePath } from '../storage/storage-paths';
import { STORAGE_DIRECTORIES, assertStorageAvailable } from '../storage/storage-service';
import { assertDatabaseFile, DATABASE_BUSY_TIMEOUT_MS } from '../database/database-connection';

export const ACCESS_ENVIRONMENT_FILENAME = '.studio-environment.json';
export interface AccessEnvironment {
  readonly datasetId: string;
  readonly environment: 'development' | 'test';
  readonly formatVersion: 1;
}
export type AccessStorageErrorCode = 'SETUP_REQUIRED' | 'STORAGE_UNAVAILABLE' | 'SCHEMA_INCOMPATIBLE';

/** Public messages deliberately contain no filesystem paths or SQLite diagnostics. */
export class AccessStorageError extends Error {
  constructor(readonly code: AccessStorageErrorCode) {
    super(code === 'SETUP_REQUIRED' ? 'Staff access requires explicit local setup.'
      : code === 'SCHEMA_INCOMPATIBLE' ? 'The staff access database is incompatible.'
        : 'The staff access storage is unavailable.');
    this.name = 'AccessStorageError';
  }
}
export function toAccessStorageError(error: unknown): AccessStorageError {
  return error instanceof AccessStorageError ? error : new AccessStorageError('STORAGE_UNAVAILABLE');
}
function isMissing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}
function assertOwner(entry: fs.Stats): void {
  if (typeof process.getuid !== 'function' || entry.uid !== process.getuid()) {
    throw new AccessStorageError('STORAGE_UNAVAILABLE');
  }
}
export function assertPrivateAccessDirectory(directory: string): void {
  assertNoSymbolicLinks(directory);
  const entry = fs.lstatSync(directory);
  assertOwner(entry);
  if (!entry.isDirectory() || (entry.mode & 0o777) !== 0o700) {
    throw new AccessStorageError('STORAGE_UNAVAILABLE');
  }
}
export function assertPrivateAccessFile(filename: string): void {
  assertNoSymbolicLinks(filename);
  const entry = fs.lstatSync(filename);
  assertOwner(entry);
  if (!entry.isFile() || entry.isSymbolicLink() || entry.nlink !== 1 || (entry.mode & 0o777) !== 0o600) {
    throw new AccessStorageError('STORAGE_UNAVAILABLE');
  }
}

/** The running package is the trust anchor; a caller cannot invent a different app root. */
export function assertAccessEnvironmentLocation(settings: DataSettings, kind: AccessEnvironment['environment']): void {
  try {
    if (kind !== 'development' && kind !== 'test') throw new AccessStorageError('STORAGE_UNAVAILABLE');
    assertSafeDataSettings(settings);
    const actualRoot = fs.realpathSync.native(process.cwd());
    if (fs.realpathSync.native(settings.applicationRoot) !== actualRoot) {
      throw new AccessStorageError('STORAGE_UNAVAILABLE');
    }
    const packageInfo: unknown = JSON.parse(fs.readFileSync(path.join(actualRoot, 'package.json'), 'utf8'));
    if (!packageInfo || typeof packageInfo !== 'object' || !('name' in packageInfo)
      || packageInfo.name !== 'reschuhe-studio-os') throw new AccessStorageError('STORAGE_UNAVAILABLE');
    const projectRoot = path.dirname(actualRoot);
    const developmentRoot = path.join(projectRoot, '02-Studio-Data');
    const testParent = path.join(projectRoot, '.test-work');
    if (kind === 'development' ? settings.dataRoot !== developmentRoot
      : settings.dataRoot === testParent || !isWithin(testParent, settings.dataRoot)) {
      throw new AccessStorageError('STORAGE_UNAVAILABLE');
    }
    // Existing parent aliases are checked even before the dataset itself exists.
    assertNoSymbolicLinks(kind === 'development' ? developmentRoot : testParent);
  } catch (error) {
    throw toAccessStorageError(error);
  }
}

/** Dataset directories and SQLite artifacts must be private before handling credentials. */
export function assertPrivateAccessStorage(settings: DataSettings, kind: AccessEnvironment['environment']): void {
  assertAccessEnvironmentLocation(settings, kind);
  assertStorageAvailable(settings);
  if (kind === 'test') {
    let current = settings.dataRoot;
    const testParent = path.join(path.dirname(settings.applicationRoot), '.test-work');
    while (true) {
      assertPrivateAccessDirectory(current);
      if (current === testParent) break;
      current = path.dirname(current);
    }
  }
  for (const directory of [settings.dataRoot, ...STORAGE_DIRECTORIES.map((item) => resolveStoragePath(settings, item))]) {
    assertPrivateAccessDirectory(directory);
  }
  assertDatabaseFile(settings);
  assertPrivateAccessFile(settings.databasePath);
  for (const suffix of ['-wal', '-shm', '-journal']) {
    try { assertPrivateAccessFile(`${settings.databasePath}${suffix}`); }
    catch (error) { if (!isMissing(error)) throw error; }
  }
}

/** Presence is checked with lstat, so a dangling marker link cannot select legacy fallback. */
export function hasAccessEnvironmentMarker(settings: DataSettings): boolean {
  try {
    fs.lstatSync(path.join(settings.dataRoot, ACCESS_ENVIRONMENT_FILENAME));
    return true;
  } catch (error) {
    if (isMissing(error)) return false;
    throw toAccessStorageError(error);
  }
}
export function readAccessEnvironment(settings: DataSettings): AccessEnvironment {
  let descriptor: number | undefined;
  try {
    assertSafeDataSettings(settings);
    const markerPath = resolveStoragePath(settings, ACCESS_ENVIRONMENT_FILENAME);
    let markerEntry: fs.Stats;
    try { markerEntry = fs.lstatSync(markerPath); }
    catch (error) {
      if (isMissing(error)) throw new AccessStorageError('SETUP_REQUIRED');
      throw error;
    }
    assertPrivateAccessFile(markerPath);
    if (markerEntry.size < 2 || markerEntry.size > 1024) throw new AccessStorageError('STORAGE_UNAVAILABLE');
    descriptor = fs.openSync(markerPath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    const opened = fs.fstatSync(descriptor);
    if (opened.dev !== markerEntry.dev || opened.ino !== markerEntry.ino || opened.nlink !== 1) {
      throw new AccessStorageError('STORAGE_UNAVAILABLE');
    }
    const marker: unknown = JSON.parse(fs.readFileSync(descriptor, 'utf8'));
    if (!marker || typeof marker !== 'object' || Array.isArray(marker)
      || Object.keys(marker).sort().join(',') !== 'datasetId,environment,formatVersion'
      || !('datasetId' in marker) || typeof marker.datasetId !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(marker.datasetId)
      || !('environment' in marker) || (marker.environment !== 'development' && marker.environment !== 'test')
      || !('formatVersion' in marker) || marker.formatVersion !== 1) {
      throw new AccessStorageError('STORAGE_UNAVAILABLE');
    }
    assertPrivateAccessStorage(settings, marker.environment);
    return Object.freeze({ datasetId: marker.datasetId, environment: marker.environment, formatVersion: 1 });
  } catch (error) {
    throw toAccessStorageError(error);
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
  }
}

function assertVerifiedLegacyBackups(settings: DataSettings): void {
  const directory = resolveStoragePath(settings, 'Backups');
  try { fs.lstatSync(directory); } catch (error) { if (isMissing(error)) return; throw error; }
  assertPrivateAccessDirectory(directory);
  const names = fs.readdirSync(directory);
  // Validate the whole directory before opening any SQLite snapshot or sidecar.
  for (const name of names) {
    if (name === '.DS_Store') {
      const entry = fs.lstatSync(path.join(directory, name));
      if (!entry.isFile() || entry.isSymbolicLink() || entry.nlink !== 1) throw new AccessStorageError('STORAGE_UNAVAILABLE');
      continue;
    }
    if (!/^(?:staff-access|studio-database)-[0-9T-Z-]+-[0-9a-f-]{36}\.sqlite(?:\.manifest\.json)?$/.test(name)) {
      throw new AccessStorageError('STORAGE_UNAVAILABLE');
    }
    assertPrivateAccessFile(path.join(directory, name));
  }
  for (const name of names) {
    if (name === '.DS_Store' || name.endsWith('.manifest.json')) continue;
    const backup = path.join(directory, name);
    const manifestPath = `${backup}.manifest.json`;
    assertPrivateAccessFile(manifestPath);
    const manifest: unknown = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const hash = createHash('sha256').update(fs.readFileSync(backup)).digest('hex');
    if (!manifest || typeof manifest !== 'object' || !('schemaVersion' in manifest) || manifest.schemaVersion !== 0
      || !('restoreVerified' in manifest) || manifest.restoreVerified !== true
      || !('sha256' in manifest) || manifest.sha256 !== hash) throw new AccessStorageError('STORAGE_UNAVAILABLE');
    let sqlite: Database.Database | undefined;
    try {
      sqlite = new Database(backup, { readonly: true, fileMustExist: true, timeout: DATABASE_BUSY_TIMEOUT_MS });
      sqlite.pragma('query_only = ON');
      sqlite.pragma('foreign_keys = ON');
      sqlite.pragma('trusted_schema = OFF');
      if (sqlite.pragma('user_version', { simple: true }) !== 0
        || sqlite.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().length !== 0
        || sqlite.pragma('quick_check(1)', { simple: true }) !== 'ok') throw new AccessStorageError('SCHEMA_INCOMPATIBLE');
    } finally { sqlite?.close(); }
  }
  for (const name of names.filter((item) => item.endsWith('.manifest.json'))) {
    assertPrivateAccessFile(path.join(directory, name.slice(0, -'.manifest.json'.length)));
  }
}

/** Filesystem-only portion stays stable across a concurrent explicit schema upgrade. */
export function assertEmptyAccessEnvironmentFiles(settings: DataSettings, kind: AccessEnvironment['environment']): void {
  try {
    assertPrivateAccessStorage(settings, kind);
    const directories = new Set<string>(STORAGE_DIRECTORIES);
    function inspect(relative: string): void {
      const directory = relative ? resolveStoragePath(settings, relative) : settings.dataRoot;
      for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
        const next = relative ? `${relative}/${item.name}` : item.name;
        if (item.name === '.DS_Store') {
          const info = fs.lstatSync(path.join(directory, item.name));
          if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) throw new AccessStorageError('STORAGE_UNAVAILABLE');
          continue;
        }
        if (!relative && item.name === ACCESS_ENVIRONMENT_FILENAME) {
          const marker = readAccessEnvironment(settings);
          if (marker.environment !== kind) throw new AccessStorageError('STORAGE_UNAVAILABLE');
          continue;
        }
        if (!relative && item.name === 'Backups') { assertVerifiedLegacyBackups(settings); continue; }
        if (item.isDirectory() && directories.has(next)) { inspect(next); continue; }
        if (relative === 'Database' && ['reschuhe-studio.sqlite', 'reschuhe-studio.sqlite-wal',
          'reschuhe-studio.sqlite-shm', 'reschuhe-studio.sqlite-journal'].includes(item.name)) continue;
        throw new AccessStorageError('STORAGE_UNAVAILABLE');
      }
    }
    inspect('');
  } catch (error) { throw toAccessStorageError(error); }
}

/** Strictly recognize only the empty Stage00 dataset, before attaching an identity. */
export function assertEmptyAccessEnvironment(settings: DataSettings, kind: AccessEnvironment['environment']): void {
  let sqlite: Database.Database | undefined;
  try {
    assertEmptyAccessEnvironmentFiles(settings, kind);
    sqlite = new Database(settings.databasePath, { readonly: true, fileMustExist: true, timeout: DATABASE_BUSY_TIMEOUT_MS });
    sqlite.pragma('query_only = ON');
    sqlite.pragma('trusted_schema = OFF');
    sqlite.pragma('foreign_keys = ON');
    const tables = sqlite.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
    if (sqlite.pragma('user_version', { simple: true }) !== 0 || tables.length !== 0
      || sqlite.pragma('quick_check(1)', { simple: true }) !== 'ok') throw new AccessStorageError('SCHEMA_INCOMPATIBLE');
  } catch (error) {
    throw toAccessStorageError(error);
  } finally { sqlite?.close(); }
}

/** Explicit command only. Never creates a database, seeds users, or replaces a marker. */
export function initializeAccessEnvironment(settings: DataSettings, kind: AccessEnvironment['environment']): AccessEnvironment {
  try {
    assertAccessEnvironmentLocation(settings, kind);
    if (hasAccessEnvironmentMarker(settings)) {
      const existing = readAccessEnvironment(settings);
      if (existing.environment !== kind) throw new AccessStorageError('STORAGE_UNAVAILABLE');
      return existing;
    }
    assertEmptyAccessEnvironment(settings, kind);
    const marker: AccessEnvironment = { datasetId: randomUUID(), environment: kind, formatVersion: 1 };
    const markerPath = resolveStoragePath(settings, ACCESS_ENVIRONMENT_FILENAME);
    let descriptor: number;
    try { descriptor = fs.openSync(markerPath, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600); }
    catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST') {
        const existing = readAccessEnvironment(settings);
        if (existing.environment !== kind) throw new AccessStorageError('STORAGE_UNAVAILABLE');
        return existing;
      }
      throw error;
    }
    try { fs.writeFileSync(descriptor, `${JSON.stringify(marker, null, 2)}\n`); fs.fsyncSync(descriptor); }
    finally { fs.closeSync(descriptor); }
    return readAccessEnvironment(settings);
  } catch (error) { throw toAccessStorageError(error); }
}
