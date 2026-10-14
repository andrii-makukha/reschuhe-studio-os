import 'server-only';

export type StorageErrorCode =
  | 'STORAGE_INVALID_CONFIGURATION'
  | 'STORAGE_UNSAFE_PATH'
  | 'STORAGE_MISSING'
  | 'STORAGE_PERMISSION_DENIED'
  | 'STORAGE_DISK_FULL'
  | 'STORAGE_IO_ERROR'
  | 'DATABASE_UNAVAILABLE';

const messages: Record<StorageErrorCode, string> = {
  STORAGE_INVALID_CONFIGURATION: 'The storage configuration is invalid.',
  STORAGE_UNSAFE_PATH: 'The storage path is not permitted.',
  STORAGE_MISSING: 'The storage has not been initialized.',
  STORAGE_PERMISSION_DENIED: 'The storage cannot be accessed with the current permissions.',
  STORAGE_DISK_FULL: 'The storage has insufficient available space.',
  STORAGE_IO_ERROR: 'The storage operation could not be completed.',
  DATABASE_UNAVAILABLE: 'The database could not be verified.',
};

/** Safe for controlled diagnostics: neither messages nor codes contain local paths. */
export class StorageError extends Error {
  readonly code: StorageErrorCode;

  constructor(code: StorageErrorCode) {
    super(messages[code]);
    this.name = 'StorageError';
    this.code = code;
  }
}

export function toStorageError(error: unknown): StorageError {
  if (error instanceof StorageError) return error;
  const code = typeof error === 'object' && error !== null && 'code' in error
    ? String(error.code) : '';
  if (code === 'ENOENT') return new StorageError('STORAGE_MISSING');
  if (['EACCES', 'EPERM', 'EROFS', 'SQLITE_READONLY'].includes(code)) {
    return new StorageError('STORAGE_PERMISSION_DENIED');
  }
  if (['ENOSPC', 'EDQUOT', 'SQLITE_FULL'].includes(code)) {
    return new StorageError('STORAGE_DISK_FULL');
  }
  if (code.startsWith('SQLITE_')) return new StorageError('DATABASE_UNAVAILABLE');
  return new StorageError('STORAGE_IO_ERROR');
}
