import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAccessTestRoot } from '../support/access-test-root';
import { getDataSettings } from '../../src/server/config/data-settings';
import {
  ACCESS_ENVIRONMENT_FILENAME, initializeAccessEnvironment, readAccessEnvironment,
} from '../../src/server/config/data-environment';
import { migrateStaffAccess, STAFF_ACCESS_MIGRATION_CHECKSUM } from '../../src/server/database/access-migrations';
import { openAccessDatabase, openReadonlyAccessDatabase } from '../../src/server/database/access-database';
import { backupAccessDatabase } from '../../src/server/database/access-backup';
import { checkDatabaseHealth, DATABASE_HEALTH_MAX_BYTES } from '../../src/server/database/database-health';

const fixtures: ReturnType<typeof createAccessTestRoot>[] = [];
function fixture(migrate = true) {
  const result = createAccessTestRoot({ migrate });
  fixtures.push(result);
  return result;
}
function markerPath(root: string) { return path.join(root, ACCESS_ENVIRONMENT_FILENAME); }
function digest(filename: string) { return createHash('sha256').update(fs.readFileSync(filename)).digest('hex'); }
function insertEmployee(sqlite: Database.Database, id = 'synthetic-employee') {
  sqlite.prepare('INSERT INTO employee_accounts(id,login,display_name,locale,active,version,auth_version,created_at,updated_at) VALUES(?,?,?,\'de\',1,1,1,1,1)')
    .run(id, id, 'Synthetic employee');
}
afterEach(() => { for (const item of fixtures.splice(0)) item.cleanup(); });

describe('explicit staff dataset environment', () => {
  it('preserves a private marker and ignores NODE_ENV as a dataset selector', () => {
    const { settings, root } = fixture(false);
    const before = fs.readFileSync(markerPath(root));
    const first = readAccessEnvironment(settings);
    try {
      vi.stubEnv('NODE_ENV', 'production');
      expect(initializeAccessEnvironment(settings, 'test')).toEqual(first);
      expect(readAccessEnvironment(settings).environment).toBe('test');
    } finally { vi.unstubAllEnvs(); }
    expect(fs.readFileSync(markerPath(root))).toEqual(before);
    expect(fs.statSync(markerPath(root)).mode & 0o777).toBe(0o600);
    expect(fs.statSync(root).mode & 0o777).toBe(0o700);
  });

  it('refuses unknown locations and a test path presented as development before writing', () => {
    const applicationRoot = process.cwd();
    const unknown = path.join(path.dirname(applicationRoot), `.unknown-access-${randomUUID()}`);
    const settings = getDataSettings(applicationRoot, { RS_DATA_ROOT: unknown });
    expect(() => initializeAccessEnvironment(settings, 'development')).toThrow();
    expect(() => initializeAccessEnvironment(settings, 'test')).toThrow();
    expect(() => migrateStaffAccess(settings)).toThrow();
    expect(fs.existsSync(unknown)).toBe(false);
    const test = fixture(false);
    const before = digest(test.settings.databasePath);
    expect(() => initializeAccessEnvironment(test.settings, 'development')).toThrow();
    expect(digest(test.settings.databasePath)).toBe(before);
  });

  it('requires an existing explicit marker and does not initialize on read', () => {
    const { settings, root } = fixture(false);
    fs.unlinkSync(markerPath(root));
    const before = digest(settings.databasePath);
    expect(() => readAccessEnvironment(settings)).toThrowError(expect.objectContaining({ code: 'SETUP_REQUIRED' }));
    expect(() => openAccessDatabase(settings)).toThrow();
    expect(() => migrateStaffAccess(settings)).toThrow();
    expect(fs.existsSync(markerPath(root))).toBe(false);
    expect(digest(settings.databasePath)).toBe(before);
    const initialized = initializeAccessEnvironment(settings, 'test');
    expect(initialized.environment).toBe('test');
    expect(migrateStaffAccess(settings)).toBe('created');
  });

  it.each(['production', 'unknown'])('rejects a %s marker without changing any database bytes', (environment) => {
    const { settings, root } = fixture();
    const before = digest(settings.databasePath);
    const marker = { ...readAccessEnvironment(settings), environment };
    fs.writeFileSync(markerPath(root), JSON.stringify(marker));
    expect(() => readAccessEnvironment(settings)).toThrow();
    expect(() => migrateStaffAccess(settings)).toThrow();
    expect(checkDatabaseHealth(settings)).toBe(false);
    expect(digest(settings.databasePath)).toBe(before);
  });

  it('rejects customer files and existing user tables during marker preparation', () => {
    const { settings, root } = fixture(false);
    fs.unlinkSync(markerPath(root));
    const customerFile = path.join(root, 'Customers', 'B2C', 'synthetic-file.txt');
    fs.writeFileSync(customerFile, 'Synthetic unknown data', { mode: 0o600 });
    expect(() => initializeAccessEnvironment(settings, 'test')).toThrow();
    expect(fs.readFileSync(customerFile, 'utf8')).toBe('Synthetic unknown data');
    expect(fs.existsSync(markerPath(root))).toBe(false);
    fs.unlinkSync(customerFile);
    const sqlite = new Database(settings.databasePath);
    sqlite.exec('CREATE TABLE unknown_synthetic_table(id INTEGER)');
    sqlite.close();
    const before = digest(settings.databasePath);
    expect(() => initializeAccessEnvironment(settings, 'test')).toThrow();
    expect(digest(settings.databasePath)).toBe(before);
    expect(fs.existsSync(markerPath(root))).toBe(false);
  });

  it('refuses marker links, including dangling links, and does not use legacy health fallback', () => {
    const { settings, root } = fixture();
    const marker = markerPath(root);
    const moved = path.join(root, 'marker-copy.json');
    fs.renameSync(marker, moved);
    const original = fs.readFileSync(moved);
    fs.symlinkSync(moved, marker);
    expect(() => readAccessEnvironment(settings)).toThrow();
    expect(checkDatabaseHealth(settings)).toBe(false);
    expect(fs.readFileSync(moved)).toEqual(original);
    fs.unlinkSync(marker);
    fs.symlinkSync(path.join(root, 'missing-marker.json'), marker);
    expect(checkDatabaseHealth(settings)).toBe(false);
    fs.unlinkSync(marker);
    fs.linkSync(moved, marker);
    expect(() => readAccessEnvironment(settings)).toThrow();
  });

  it('refuses public storage permissions and a spoofed application root', () => {
    const { settings, root } = fixture();
    fs.chmodSync(path.join(root, 'Database'), 0o755);
    expect(() => openAccessDatabase(settings)).toThrow();
    fs.chmodSync(path.join(root, 'Database'), 0o700);
    fs.chmodSync(markerPath(root), 0o644);
    expect(() => readAccessEnvironment(settings)).toThrow();
    fs.chmodSync(markerPath(root), 0o600);
    const fake = getDataSettings(path.join(root, 'FakeApplication'), { RS_DATA_ROOT: path.join(root, 'OtherData') });
    expect(() => initializeAccessEnvironment(fake, 'test')).toThrow();
    expect(fs.existsSync(fake.dataRoot)).toBe(false);
  });
});

describe('versioned staff schema and guarded connections', () => {
  it('migrates exactly once and preserves bootstrap state and employees on repeated calls', () => {
    const { settings } = fixture(false);
    expect(migrateStaffAccess(settings)).toBe('created');
    const connection = openAccessDatabase(settings);
    try {
      expect(connection.sqlite.pragma('user_version', { simple: true })).toBe(37);
      expect(connection.sqlite.pragma('foreign_keys', { simple: true })).toBe(1);
      expect(connection.sqlite.pragma('journal_mode', { simple: true })).toBe('wal');
      expect(connection.sqlite.pragma('synchronous', { simple: true })).toBe(2);
      expect(connection.sqlite.pragma('busy_timeout', { simple: true })).toBe(5000);
      expect(connection.sqlite.pragma('trusted_schema', { simple: true })).toBe(0);
      insertEmployee(connection.sqlite);
      connection.sqlite.exec('UPDATE application_metadata SET bootstrap_completed=1 WHERE singleton=1');
    } finally { connection.close(); }
    expect(migrateStaffAccess(settings)).toBe('existing');
    const read = openReadonlyAccessDatabase(settings);
    try {
      expect(read.sqlite.prepare('SELECT id FROM employee_accounts').all()).toHaveLength(1);
      expect(read.sqlite.pragma('query_only', { simple: true })).toBe(1);
      expect(read.sqlite.prepare('SELECT bootstrap_completed FROM application_metadata').get()).toEqual({ bootstrap_completed: 1 });
      expect(read.sqlite.prepare('SELECT checksum FROM schema_migrations').get()).toEqual({ checksum: STAFF_ACCESS_MIGRATION_CHECKSUM });
      expect(() => read.sqlite.exec('DELETE FROM employee_accounts')).toThrow();
    } finally { read.close(); }
  });

  it('serializes two explicit migration processes without duplicating schema or metadata', async () => {
    const { settings } = fixture(false);
    function runMigration(): Promise<string> {
      return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, ['--conditions=react-server', '--import', 'tsx', '--input-type=module', '-e',
          "import {getDataSettings} from './src/server/config/data-settings.ts'; import {migrateStaffAccess} from './src/server/database/access-migrations.ts'; process.stdout.write(migrateStaffAccess(getDataSettings()));"],
        { cwd: settings.applicationRoot, env: { ...process.env, RS_DATA_ROOT: settings.dataRoot }, stdio: ['ignore', 'pipe', 'pipe'] });
        let output = '';
        let errorOutput = '';
        child.stdout.on('data', (chunk: Buffer) => { output += chunk.toString(); });
        child.stderr.on('data', (chunk: Buffer) => { errorOutput += chunk.toString(); });
        child.on('error', reject);
        child.on('close', (code) => code === 0 ? resolve(output) : reject(new Error(errorOutput)));
      });
    }
    expect((await Promise.all([runMigration(), runMigration()])).sort()).toEqual(['created', 'existing']);
    const read = openReadonlyAccessDatabase(settings);
    try {
      expect(read.sqlite.prepare('SELECT COUNT(*) AS total FROM application_metadata').get()).toEqual({ total: 1 });
      expect(read.sqlite.prepare('SELECT COUNT(*) AS total FROM schema_migrations').get()).toEqual({ total: 37 });
      expect(read.sqlite.prepare('SELECT COUNT(*) AS total FROM employee_accounts').get()).toEqual({ total: 0 });
    } finally { read.close(); }
  });

  it('leaves version zero intact when another native writer refuses the migration lock', () => {
    const { settings } = fixture(false);
    const writer = new Database(settings.databasePath);
    writer.pragma('journal_mode=WAL');
    writer.exec('BEGIN IMMEDIATE');
    try {
      expect(() => migrateStaffAccess(settings)).toThrowError(expect.objectContaining({ code: 'STORAGE_UNAVAILABLE' }));
      expect(writer.pragma('user_version', { simple: true })).toBe(0);
      expect(writer.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()).toEqual([]);
    } finally { writer.exec('ROLLBACK'); writer.close(); }
    expect(migrateStaffAccess(settings)).toBe('created');
  }, 10_000);

  it('enforces SQL foreign keys and transaction rollback on native SQLite', () => {
    const { settings } = fixture();
    const connection = openAccessDatabase(settings);
    try {
      expect(() => connection.sqlite.prepare('INSERT INTO employee_roles(employee_id,role) VALUES(?,?)').run('missing', 'Admin')).toThrow();
      expect(() => connection.sqlite.transaction(() => {
        insertEmployee(connection.sqlite);
        connection.sqlite.prepare('INSERT INTO employee_roles(employee_id,role) VALUES(?,?)').run('synthetic-employee', 'Unsupported');
      }).immediate()).toThrow();
      expect(connection.sqlite.prepare('SELECT id FROM employee_accounts').all()).toEqual([]);
    } finally { connection.close(); }
  });

  it('does not create employees or finish bootstrap when opening or checking health', () => {
    const { settings } = fixture();
    const before = digest(settings.databasePath);
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(checkDatabaseHealth(settings)).toBe(true);
      const connection = openAccessDatabase(settings);
      try {
        expect(connection.sqlite.prepare('SELECT id FROM employee_accounts').all()).toEqual([]);
        expect(connection.sqlite.prepare('SELECT bootstrap_completed FROM application_metadata').get()).toEqual({ bootstrap_completed: 0 });
      } finally { connection.close(); }
    }
    expect(digest(settings.databasePath)).toBe(before);
  });

  it.each(['version', 'checksum', 'dataset', 'environment', 'table'])('fails closed for incompatible %s and preserves the source', (kind) => {
    const { settings } = fixture();
    const connection = openAccessDatabase(settings);
    try {
      if (kind === 'version') connection.sqlite.pragma('user_version=99');
      if (kind === 'checksum') connection.sqlite.exec("UPDATE schema_migrations SET checksum='modified'");
      if (kind === 'dataset') connection.sqlite.prepare('UPDATE application_metadata SET dataset_id=?').run(randomUUID());
      if (kind === 'environment') connection.sqlite.exec("UPDATE application_metadata SET environment='development'");
      if (kind === 'table') connection.sqlite.exec('ALTER TABLE access_commands RENAME TO incompatible_commands');
    } finally { connection.close(); }
    const before = digest(settings.databasePath);
    expect(() => migrateStaffAccess(settings)).toThrowError(expect.objectContaining({ code: 'SCHEMA_INCOMPATIBLE' }));
    expect(() => openAccessDatabase(settings)).toThrow();
    expect(checkDatabaseHealth(settings)).toBe(false);
    expect(digest(settings.databasePath)).toBe(before);
  });

  it('refuses missing or corrupt databases without replacing them or leaking paths', () => {
    const { settings } = fixture();
    fs.unlinkSync(settings.databasePath);
    expect(() => openAccessDatabase(settings)).toThrow();
    expect(() => migrateStaffAccess(settings)).toThrow();
    expect(fs.existsSync(settings.databasePath)).toBe(false);
    fs.writeFileSync(settings.databasePath, 'Synthetic corrupt SQLite', { mode: 0o600 });
    const before = fs.readFileSync(settings.databasePath);
    for (const operation of [() => openAccessDatabase(settings), () => migrateStaffAccess(settings)]) {
      try { operation(); expect.fail('Must fail'); }
      catch (error) {
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).not.toContain(settings.dataRoot);
      }
    }
    expect(fs.readFileSync(settings.databasePath)).toEqual(before);
    expect(checkDatabaseHealth(settings)).toBe(false);
  });

  it('refuses a version-zero database with unknown tables without a partial migration', () => {
    const { settings } = fixture(false);
    const sqlite = new Database(settings.databasePath);
    sqlite.exec('CREATE TABLE synthetic_unknown(id INTEGER); INSERT INTO synthetic_unknown VALUES(7)');
    sqlite.close();
    const before = digest(settings.databasePath);
    expect(() => migrateStaffAccess(settings)).toThrowError(expect.objectContaining({ code: 'SCHEMA_INCOMPATIBLE' }));
    expect(digest(settings.databasePath)).toBe(before);
    const inspect = new Database(settings.databasePath, { readonly: true });
    expect(inspect.prepare('SELECT id FROM synthetic_unknown').get()).toEqual({ id: 7 });
    expect(inspect.prepare("SELECT name FROM sqlite_schema WHERE name='application_metadata'").get()).toBeUndefined();
    inspect.close();
  });
});

describe('live WAL health and verified online backup', () => {
  it('reads active committed WAL and has no Stage00 memory-size ceiling', async () => {
    const { settings } = fixture();
    const writer = openAccessDatabase(settings);
    try {
      writer.sqlite.pragma('wal_autocheckpoint=0');
      insertEmployee(writer.sqlite);
      // Synthetic rate data makes the live dataset larger than the legacy snapshot bound.
      writer.sqlite.prepare('INSERT INTO access_rate_buckets(id,window_started_at,attempts,updated_at) VALUES(?,1,1,1)')
        .run('x'.repeat(DATABASE_HEALTH_MAX_BYTES + 1024));
      expect(fs.statSync(`${settings.databasePath}-wal`).size).toBeGreaterThan(DATABASE_HEALTH_MAX_BYTES);
      expect(checkDatabaseHealth(settings)).toBe(true);
      const read = openReadonlyAccessDatabase(settings);
      expect(read.sqlite.prepare('SELECT id FROM employee_accounts').all()).toHaveLength(1);
      read.close();
      const result = await backupAccessDatabase(settings);
      expect(result.restoreVerified).toBe(true);
      expect(result.schemaVersion).toBe(37);
      expect(result.datasetId).toBe(readAccessEnvironment(settings).datasetId);
      expect(digest(result.backupPath)).toBe(result.sha256);
      expect(fs.statSync(result.backupPath).mode & 0o777).toBe(0o600);
      expect(fs.statSync(result.manifestPath).mode & 0o777).toBe(0o600);
      const snapshot = new Database(result.backupPath, { readonly: true });
      expect(snapshot.prepare('SELECT id FROM employee_accounts').all()).toEqual([{ id: 'synthetic-employee' }]);
      expect(snapshot.prepare('SELECT COUNT(*) AS total FROM access_rate_buckets').get()).toEqual({ total: 1 });
      expect(snapshot.pragma('integrity_check', { simple: true })).toBe('ok');
      expect(snapshot.pragma('foreign_key_check')).toEqual([]);
      snapshot.close();
      const manifestText = fs.readFileSync(result.manifestPath, 'utf8');
      expect(manifestText).not.toContain('Synthetic employee');
      expect(manifestText).not.toContain(settings.dataRoot);
      expect(fs.readdirSync(path.join(path.dirname(settings.applicationRoot), '.test-work'))
        .filter((item) => item.startsWith(`access-restore-${readAccessEnvironment(settings).datasetId}-`))).toEqual([]);
    } finally { writer.close(); }
  });

  it('backs up an explicitly marked empty dataset before its first migration', async () => {
    const { settings } = fixture(false);
    const result = await backupAccessDatabase(settings);
    expect(result.schemaVersion).toBe(0);
    expect(result.restoreVerified).toBe(true);
    expect(fs.readdirSync(path.dirname(result.backupPath)).sort()).toEqual([path.basename(result.backupPath), path.basename(result.manifestPath)].sort());
    expect(migrateStaffAccess(settings)).toBe('created');
    expect(checkDatabaseHealth(settings)).toBe(true);
  });

  it('recognizes a verified empty pre-migration backup when preparing an unmarked fixture', async () => {
    const { settings, root } = fixture(false);
    const result = await backupAccessDatabase(settings);
    fs.unlinkSync(markerPath(root));
    expect(initializeAccessEnvironment(settings, 'test').environment).toBe('test');
    expect(digest(result.backupPath)).toBe(result.sha256);
    expect(migrateStaffAccess(settings)).toBe('created');
  });

  it('does not accept unknown data hidden inside a claimed empty legacy backup', async () => {
    const { settings, root } = fixture(false);
    const result = await backupAccessDatabase(settings);
    const backup = new Database(result.backupPath);
    backup.exec('CREATE TABLE synthetic_unknown(id INTEGER); INSERT INTO synthetic_unknown VALUES(7)');
    backup.close();
    const manifest: Record<string, unknown> = JSON.parse(fs.readFileSync(result.manifestPath, 'utf8'));
    manifest.sha256 = digest(result.backupPath);
    fs.writeFileSync(result.manifestPath, JSON.stringify(manifest));
    fs.unlinkSync(markerPath(root));
    expect(() => initializeAccessEnvironment(settings, 'test')).toThrow();
    expect(fs.existsSync(markerPath(root))).toBe(false);
    const inspect = new Database(result.backupPath, { readonly: true });
    expect(inspect.prepare('SELECT id FROM synthetic_unknown').get()).toEqual({ id: 7 });
    inspect.close();
  });

  it('rejects a backup of an unknown dataset without creating output', async () => {
    const { settings, root } = fixture();
    const before = digest(settings.databasePath);
    const marker = { ...readAccessEnvironment(settings), environment: 'production' };
    fs.writeFileSync(markerPath(root), JSON.stringify(marker));
    await expect(backupAccessDatabase(settings)).rejects.toThrow();
    expect(fs.existsSync(path.join(root, 'Backups'))).toBe(false);
    expect(digest(settings.databasePath)).toBe(before);
  });

  it('refuses an unsafe backup directory and preserves the source on failure', async () => {
    const { settings, root } = fixture();
    const outside = path.join(root, 'SyntheticOtherFolder');
    fs.mkdirSync(outside, { mode: 0o700 });
    fs.symlinkSync(outside, path.join(root, 'Backups'));
    const before = digest(settings.databasePath);
    await expect(backupAccessDatabase(settings)).rejects.toThrow();
    expect(fs.readdirSync(outside)).toEqual([]);
    expect(digest(settings.databasePath)).toBe(before);
  });
});
