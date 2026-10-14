import 'server-only';

import fs from 'node:fs';
import path from 'node:path';
import { getDataSettings, isWithin, type DataSettings } from '../config/data-settings';
import { StorageError, toStorageError } from './storage-error';

/** Reject symbolic links in all existing path components; never follow a data link. */
export function assertNoSymbolicLinks(absolutePath: string): void {
  const parsed = path.parse(absolutePath);
  let current = parsed.root;
  for (const segment of absolutePath.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    let entry: fs.Stats;
    try {
      entry = fs.lstatSync(current);
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
        return;
      }
      throw toStorageError(error);
    }
    if (entry.isSymbolicLink()) throw new StorageError('STORAGE_UNSAFE_PATH');
    if (current !== absolutePath && !entry.isDirectory()) {
      throw new StorageError('STORAGE_UNSAFE_PATH');
    }
  }
}

/** Resolve case aliases and the nearest existing parent of a new target. */
function canonicalPath(absolutePath: string): string {
  let existing = absolutePath;
  const missing: string[] = [];
  while (!fs.existsSync(existing)) {
    missing.unshift(path.basename(existing));
    const parent = path.dirname(existing);
    if (parent === existing) throw new StorageError('STORAGE_UNSAFE_PATH');
    existing = parent;
  }
  return path.join(fs.realpathSync.native(existing), ...missing);
}

/** Validate even manually constructed settings before any filesystem operation. */
export function assertSafeDataSettings(settings: DataSettings): void {
  const expected = getDataSettings(settings.applicationRoot, { RS_DATA_ROOT: settings.dataRoot });
  if (settings.databasePath !== expected.databasePath) {
    throw new StorageError('STORAGE_UNSAFE_PATH');
  }
  assertNoSymbolicLinks(settings.applicationRoot);
  assertNoSymbolicLinks(settings.dataRoot);
  // realpath also closes case-insensitive filesystem aliases on macOS.
  const application = canonicalPath(settings.applicationRoot);
  const dataRoot = canonicalPath(settings.dataRoot);
  if (isWithin(application, dataRoot) || isWithin(dataRoot, application)) {
    throw new StorageError('STORAGE_UNSAFE_PATH');
  }
}

export function resolveStoragePath(settings: DataSettings, relativePath: string): string {
  assertSafeDataSettings(settings);
  const segments = relativePath.split('/');
  if (relativePath.includes('\0') || relativePath.includes('\\')
    || path.isAbsolute(relativePath) || segments.some((part) => !part || part === '.' || part === '..')) {
    throw new StorageError('STORAGE_UNSAFE_PATH');
  }
  const destination = path.resolve(settings.dataRoot, ...segments);
  if (!isWithin(settings.dataRoot, destination) || destination === settings.dataRoot) {
    throw new StorageError('STORAGE_UNSAFE_PATH');
  }
  assertNoSymbolicLinks(destination);
  return destination;
}
