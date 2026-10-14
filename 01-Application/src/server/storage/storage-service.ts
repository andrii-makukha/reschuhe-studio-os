import 'server-only';

import fs from 'node:fs';
import path from 'node:path';
import type { DataSettings } from '../config/data-settings';
import { assertSafeDataSettings, assertNoSymbolicLinks, resolveStoragePath } from './storage-paths';
import { StorageError, toStorageError } from './storage-error';

export const STORAGE_DIRECTORIES = [
  'Database', 'Customers', 'Customers/B2C', 'Customers/B2B',
  'Reports', 'Exports', 'Templates', 'Logs',
] as const;

/** Only newly created directories get 0700; never chmod an existing user directory. */
function createPrivateDirectory(directory: string): void {
  assertNoSymbolicLinks(directory);
  if (fs.existsSync(directory)) {
    if (!fs.lstatSync(directory).isDirectory()) throw new StorageError('STORAGE_UNSAFE_PATH');
    return;
  }
  const parent = path.dirname(directory);
  if (parent !== directory) createPrivateDirectory(parent);
  try {
    fs.mkdirSync(directory, { mode: 0o700 });
  } catch (error) {
    if (!(typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST')) {
      throw toStorageError(error);
    }
  }
  assertNoSymbolicLinks(directory);
  if (!fs.lstatSync(directory).isDirectory()) throw new StorageError('STORAGE_UNSAFE_PATH');
}

export function initializeStorageDirectories(settings: DataSettings): void {
  try {
    assertSafeDataSettings(settings);
    createPrivateDirectory(settings.dataRoot);
    for (const directory of STORAGE_DIRECTORIES) {
      createPrivateDirectory(resolveStoragePath(settings, directory));
    }
    assertStorageAvailable(settings);
  } catch (error) {
    throw toStorageError(error);
  }
}

/** Non-mutating availability/permission/space preflight, not a promise of future writes. */
export function assertStorageAvailable(settings: DataSettings): void {
  try {
    assertSafeDataSettings(settings);
    for (const directory of [settings.dataRoot,
      ...STORAGE_DIRECTORIES.map((name) => resolveStoragePath(settings, name))]) {
      if (!fs.lstatSync(directory).isDirectory()) throw new StorageError('STORAGE_UNSAFE_PATH');
      fs.accessSync(directory, fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK);
    }
    const disk = fs.statfsSync(settings.dataRoot);
    if (disk.bavail <= 0) throw new StorageError('STORAGE_DISK_FULL');
  } catch (error) {
    throw toStorageError(error);
  }
}

export function checkStorageHealth(settings: DataSettings): boolean {
  try {
    assertStorageAvailable(settings);
    return true;
  } catch {
    return false;
  }
}
