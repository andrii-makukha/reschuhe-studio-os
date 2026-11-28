import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { getDataSettings, type DataSettings } from '../../src/server/config/data-settings';
import { initializeStorage } from '../../src/server/database/initialize-storage';
import { assertDatabaseFile, openDatabase, DATABASE_BUSY_TIMEOUT_MS } from '../../src/server/database/database-connection';
import { checkDatabaseHealth, DATABASE_HEALTH_MAX_BYTES } from '../../src/server/database/database-health';
import { getSystemStatus } from '../../src/server/system/system-status';

let fixture: string;
let settings: DataSettings;
const connections: ReturnType<typeof openDatabase>[] = [];

beforeEach(() => {
  const testWork = path.join(process.cwd(), '.test-work');
  fs.mkdirSync(testWork, { recursive: true });
  fixture = fs.mkdtempSync(path.join(testWork, 'database-'));
  const applicationRoot = path.join(fixture, 'Application');
  fs.mkdirSync(applicationRoot);
  settings = getDataSettings(applicationRoot, { RS_DATA_ROOT: path.join(fixture, 'Data тест') });
});

afterEach(() => {
  for (const connection of connections.splice(0)) {
    if (connection.sqlite.open) connection.close();
  }
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fs.rmSync(fixture, { recursive: true, force: true });
});

function open() {
  const connection = openDatabase(settings);
  connections.push(connection);
  return connection;
}

function snapshot() {
  const folder = path.dirname(settings.databasePath);
  return fs.readdirSync(folder).sort().map((name) => ({
    name,
    contents: fs.readFileSync(path.join(folder, name)).toString('base64'),
    modified: fs.statSync(path.join(folder, name)).mtimeMs,
  }));
}

describe('explicit empty SQLite foundation', () => {
  it('does not create a missing database during a health check or connection attempt', () => {
    expect(checkDatabaseHealth(settings)).toBe(false);
    expect(() => openDatabase(settings)).toThrow();
    expect(fs.existsSync(settings.dataRoot)).toBe(false);
  });

  it('initializes a private valid empty WAL database with zero schema tables', () => {
    expect(initializeStorage(settings)).toBe('created');
    expect(fs.statSync(settings.databasePath).mode & 0o777).toBe(0o600);
    const connection = open();
    expect(connection.sqlite.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all()).toEqual([]);
    expect(connection.sqlite.pragma('user_version', { simple: true })).toBe(0);
    expect(connection.sqlite.pragma('journal_mode', { simple: true })).toBe('wal');
    expect(connection.sqlite.pragma('foreign_keys', { simple: true })).toBe(1);
    expect(connection.sqlite.pragma('busy_timeout', { simple: true })).toBe(DATABASE_BUSY_TIMEOUT_MS);
    expect(connection.sqlite.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(connection.database.get(sql`SELECT 1 AS ready`)).toEqual({ ready: 1 });
  });

  it('reinitialization preserves all database bytes and does not migrate or seed', () => {
    initializeStorage(settings);
    const before = snapshot();
    expect(initializeStorage(settings)).toBe('existing');
    expect(snapshot()).toEqual(before);
  });

  it('preserves an existing invalid database for owner inspection', () => {
    fs.mkdirSync(path.dirname(settings.databasePath), { recursive: true });
    fs.writeFileSync(settings.databasePath, 'existing owner material');
    expect(initializeStorage(settings)).toBe('existing');
    expect(checkDatabaseHealth(settings)).toBe(false);
    expect(fs.readFileSync(settings.databasePath, 'utf8')).toBe('existing owner material');
  });

  it('health checking a closed WAL database does not create sidecars or modify bytes', () => {
    initializeStorage(settings);
    const before = snapshot();
    expect(checkDatabaseHealth(settings)).toBe(true);
    expect(checkDatabaseHealth(settings)).toBe(true);
    expect(snapshot()).toEqual(before);
  });

  it('refuses a live WAL rather than reading an incomplete disk snapshot', () => {
    initializeStorage(settings);
    const connection = open();
    connection.sqlite.pragma('user_version = 1');
    const before = snapshot();
    expect(checkDatabaseHealth(settings)).toBe(false);
    expect(snapshot()).toEqual(before);
    connection.close();
    expect(checkDatabaseHealth(settings)).toBe(true);
  });

  it('bounds memory use for a database beyond the Stage 00 health-check size', () => {
    initializeStorage(settings);
    fs.truncateSync(settings.databasePath, DATABASE_HEALTH_MAX_BYTES + 1);
    expect(checkDatabaseHealth(settings)).toBe(false);
  });

  it('rejects symlinked databases and does not modify their targets', () => {
    initializeStorage(settings);
    const target = path.join(fixture, 'outside.sqlite');
    fs.renameSync(settings.databasePath, target);
    const before = fs.readFileSync(target);
    fs.symlinkSync(target, settings.databasePath);
    expect(checkDatabaseHealth(settings)).toBe(false);
    expect(() => openDatabase(settings)).toThrowError(expect.objectContaining({ code: 'STORAGE_UNSAFE_PATH' }));
    expect(fs.readFileSync(target)).toEqual(before);
  });

  it('rejects a hard-linked database without modifying either link', () => {
    initializeStorage(settings);
    const linked = path.join(fixture, 'linked.sqlite');
    fs.linkSync(settings.databasePath, linked);
    const before = fs.readFileSync(linked);
    expect(checkDatabaseHealth(settings)).toBe(false);
    expect(() => openDatabase(settings)).toThrowError(expect.objectContaining({ code: 'STORAGE_UNSAFE_PATH' }));
    expect(fs.readFileSync(linked)).toEqual(before);
  });

  it.each([false,true])('rechecks a disappearing SQLite journal and validates its replacement (link %s)', replacement => {
    initializeStorage(settings);
    const journal=settings.databasePath+'-wal', marker=path.join(fixture,'closed-journal');
    const fd=fs.openSync(marker,'wx',0o600);
    fs.unlinkSync(marker);
    const removed=fs.fstatSync(fd);
    fs.closeSync(fd);
    expect(removed.isFile() && removed.nlink===0).toBe(true);
    if(replacement)fs.symlinkSync(settings.databasePath,journal);
    const real=fs.lstatSync;
    let observations=0;
    const spy=vi.spyOn(fs,'lstatSync').mockImplementation((target,options)=>{
      if(target===journal&&++observations===1)return removed;
      return Reflect.apply(real,fs,[target,options]);
    });
    try{
      if(replacement)expect(()=>assertDatabaseFile(settings)).toThrowError(expect.objectContaining({code:'STORAGE_UNSAFE_PATH'}));
      else expect(()=>assertDatabaseFile(settings)).not.toThrow();
      expect(observations).toBe(2);
    }finally{spy.mockRestore();}
  });

  it('rejects symlinked journal files before SQLite can open them', () => {
    initializeStorage(settings);
    const target = path.join(fixture, 'owner-file');
    fs.writeFileSync(target, 'unchanged');
    fs.symlinkSync(target, `${settings.databasePath}-wal`);
    expect(checkDatabaseHealth(settings)).toBe(false);
    expect(() => openDatabase(settings)).toThrowError(expect.objectContaining({ code: 'STORAGE_UNSAFE_PATH' }));
    expect(fs.readFileSync(target, 'utf8')).toBe('unchanged');
  });

  it('persists writes, rolls back failed transactions, and enforces foreign keys in an isolated fixture', () => {
    initializeStorage(settings);
    const connection = open();
    // Deliberately generic test-only tables; no business schema enters Studio-Data.
    connection.sqlite.exec('CREATE TABLE test_parent (id INTEGER PRIMARY KEY); CREATE TABLE test_child (id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES test_parent(id));');
    connection.sqlite.prepare('INSERT INTO test_parent (id) VALUES (?)').run(1);
    connection.sqlite.prepare('INSERT INTO test_child (id, parent_id) VALUES (?, ?)').run(1, 1);
    expect(() => connection.sqlite.prepare('INSERT INTO test_child (id, parent_id) VALUES (?, ?)').run(2, 999))
      .toThrowError(expect.objectContaining({ code: 'SQLITE_CONSTRAINT_FOREIGNKEY' }));
    const transaction = connection.sqlite.transaction(() => {
      connection.sqlite.prepare('INSERT INTO test_parent (id) VALUES (?)').run(2);
      throw new Error('test rollback');
    });
    expect(transaction).toThrow('test rollback');
    connection.close();
    const reopened = open();
    expect(reopened.sqlite.prepare('SELECT id FROM test_parent').all()).toEqual([{ id: 1 }]);
    expect(reopened.sqlite.prepare('SELECT id, parent_id FROM test_child').all()).toEqual([{ id: 1, parent_id: 1 }]);
    expect(reopened.sqlite.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(reopened.sqlite.pragma('foreign_key_check')).toEqual([]);
  });

  it('returns only serializable safe status when configuration is invalid', () => {
    vi.stubEnv('RS_DATA_ROOT', 'not-absolute');
    expect(getSystemStatus()).toEqual({ application: true, storage: false, database: false });
  });
});
