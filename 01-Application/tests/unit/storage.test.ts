import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDataSettings, type DataSettings } from '../../src/server/config/data-settings';
import { resolveStoragePath } from '../../src/server/storage/storage-paths';
import { StorageError, toStorageError } from '../../src/server/storage/storage-error';
import {
  assertStorageAvailable, checkStorageHealth, initializeStorageDirectories, STORAGE_DIRECTORIES,
} from '../../src/server/storage/storage-service';

let fixture: string;
let applicationRoot: string;
let settings: DataSettings;

beforeEach(() => {
  const testWork = path.join(process.cwd(), '.test-work');
  fs.mkdirSync(testWork, { recursive: true });
  fixture = fs.mkdtempSync(path.join(testWork, 'storage-'));
  applicationRoot = path.join(fixture, 'Application');
  fs.mkdirSync(applicationRoot);
  settings = getDataSettings(applicationRoot, {
    RS_DATA_ROOT: path.join(fixture, 'Studio Data тест'),
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(fixture, { recursive: true, force: true });
});

function expectCode(action: () => unknown, code: string): void {
  expect(action).toThrowError(expect.objectContaining({ code }));
}

describe('data-root configuration and containment', () => {
  it('uses a sibling default independent of the account name', () => {
    expect(getDataSettings(applicationRoot, {}).dataRoot)
      .toBe(path.join(fixture, '02-Studio-Data'));
  });

  it('accepts an empty environment value as the documented default', () => {
    expect(getDataSettings(applicationRoot, { RS_DATA_ROOT: '' }).dataRoot)
      .toBe(path.join(fixture, '02-Studio-Data'));
  });

  it('supports absolute paths with spaces and Unicode', () => {
    initializeStorageDirectories(settings);
    expect(checkStorageHealth(settings)).toBe(true);
    expect(resolveStoragePath(settings, 'Reports/Отчет январь.pdf'))
      .toBe(path.join(settings.dataRoot, 'Reports', 'Отчет январь.pdf'));
  });

  it.each([' ', 'relative/data', '~/Desktop/data'])('rejects nonabsolute configuration: %s', (root) => {
    expectCode(() => getDataSettings(applicationRoot, { RS_DATA_ROOT: root }),
      'STORAGE_INVALID_CONFIGURATION');
  });

  it.each(['/', 'application', 'public', 'ancestor'])('rejects unsafe storage root: %s', (kind) => {
    const roots = { '/': '/', application: applicationRoot,
      public: path.join(applicationRoot, 'public'), ancestor: fixture };
    expectCode(() => getDataSettings(applicationRoot, { RS_DATA_ROOT: roots[kind as keyof typeof roots] }),
      'STORAGE_UNSAFE_PATH');
  });

  it.each(['../outside', 'Reports/../../outside', '/outside', 'Reports/../outside',
    'Reports//file', './Reports', 'Reports\\file', ''])('rejects traversal or ambiguous file paths: %s', (input) => {
    expectCode(() => resolveStoragePath(settings, input), 'STORAGE_UNSAFE_PATH');
  });

  it('rejects macOS case aliases of the source directory', () => {
    const alias = applicationRoot.toUpperCase();
    // On a case-sensitive filesystem this spelling is a distinct safe location.
    if (!fs.existsSync(alias)) return;
    const aliasedSettings = getDataSettings(applicationRoot, { RS_DATA_ROOT: alias });
    expectCode(() => initializeStorageDirectories(aliasedSettings), 'STORAGE_UNSAFE_PATH');
  });

  it('rejects a data-root symbolic link without touching its target', () => {
    const target = path.join(fixture, 'outside');
    fs.mkdirSync(target);
    fs.symlinkSync(target, settings.dataRoot);
    expectCode(() => initializeStorageDirectories(settings), 'STORAGE_UNSAFE_PATH');
    expect(fs.readdirSync(target)).toEqual([]);
  });

  it('rejects a nested symbolic link without escaping the data root', () => {
    initializeStorageDirectories(settings);
    const target = path.join(fixture, 'outside');
    fs.mkdirSync(target);
    fs.symlinkSync(target, path.join(settings.dataRoot, 'Reports', 'linked'));
    expectCode(() => resolveStoragePath(settings, 'Reports/linked/file'), 'STORAGE_UNSAFE_PATH');
    expect(fs.readdirSync(target)).toEqual([]);
  });

  it('rejects a dangling symbolic link', () => {
    initializeStorageDirectories(settings);
    fs.symlinkSync(path.join(fixture, 'missing-target'), path.join(settings.dataRoot, 'Reports', 'dangling'));
    expectCode(() => resolveStoragePath(settings, 'Reports/dangling/file'), 'STORAGE_UNSAFE_PATH');
  });

  it('rejects manually tampered database paths', () => {
    expectCode(() => initializeStorageDirectories({ ...settings,
      databasePath: path.join(fixture, 'outside.sqlite') }), 'STORAGE_UNSAFE_PATH');
  });
});

describe('explicit initialization and preflight', () => {
  it('reports a missing store without creating anything', () => {
    expect(checkStorageHealth(settings)).toBe(false);
    expect(fs.existsSync(settings.dataRoot)).toBe(false);
  });

  it('creates only required directories privately and retains existing files', () => {
    initializeStorageDirectories(settings);
    expect(fs.statSync(settings.dataRoot).mode & 0o777).toBe(0o700);
    for (const directory of STORAGE_DIRECTORIES) {
      expect(fs.statSync(path.join(settings.dataRoot, directory)).mode & 0o777).toBe(0o700);
    }
    const existing = path.join(settings.dataRoot, 'Reports', 'owner.txt');
    fs.writeFileSync(existing, 'preserve');
    fs.chmodSync(path.join(settings.dataRoot, 'Reports'), 0o750);
    initializeStorageDirectories(settings);
    expect(fs.readFileSync(existing, 'utf8')).toBe('preserve');
    expect(fs.statSync(path.join(settings.dataRoot, 'Reports')).mode & 0o777).toBe(0o750);
    expect(fs.existsSync(settings.databasePath)).toBe(false);
  });

  it('does not replace a file occupying a directory path', () => {
    fs.mkdirSync(settings.dataRoot);
    fs.writeFileSync(path.join(settings.dataRoot, 'Database'), 'owner file');
    expectCode(() => initializeStorageDirectories(settings), 'STORAGE_UNSAFE_PATH');
    expect(fs.readFileSync(path.join(settings.dataRoot, 'Database'), 'utf8')).toBe('owner file');
  });

  it.skipIf(process.getuid?.() === 0)('detects real denied permissions on an isolated test directory', () => {
    initializeStorageDirectories(settings);
    const directory = path.join(settings.dataRoot, 'Reports');
    fs.chmodSync(directory, 0o000);
    try {
      expectCode(() => assertStorageAvailable(settings), 'STORAGE_PERMISSION_DENIED');
      expect(checkStorageHealth(settings)).toBe(false);
    } finally {
      fs.chmodSync(directory, 0o700);
    }
  });

  it('returns a controlled permission error (injected, no system permissions changed)', () => {
    initializeStorageDirectories(settings);
    vi.spyOn(fs, 'accessSync').mockImplementation(() => {
      throw Object.assign(new Error('private path'), { code: 'EACCES' });
    });
    expectCode(() => assertStorageAvailable(settings), 'STORAGE_PERMISSION_DENIED');
    expect(checkStorageHealth(settings)).toBe(false);
  });

  it('returns a controlled full-disk error (injected, does not fill the real disk)', () => {
    initializeStorageDirectories(settings);
    const disk = fs.statfsSync(settings.dataRoot);
    vi.spyOn(fs, 'statfsSync').mockReturnValue({ ...disk, bavail: 0 });
    expectCode(() => assertStorageAvailable(settings), 'STORAGE_DISK_FULL');
  });

  it('translates OS write failures without exposing paths', () => {
    for (const code of ['ENOSPC', 'EDQUOT', 'SQLITE_FULL']) {
      const error = toStorageError(Object.assign(new Error(settings.dataRoot), { code }));
      expect(error).toBeInstanceOf(StorageError);
      expect(error.code).toBe('STORAGE_DISK_FULL');
      expect(error.message).not.toContain(settings.dataRoot);
    }
  });
});
