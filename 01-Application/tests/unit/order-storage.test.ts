import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAccessTestRoot } from '../support/access-test-root';
import { seedVersionTwoStorage, VERSION_TWO_TABLES, versionTwoSnapshot } from '../support/order-storage-fixture';
import { ACCESS_ENVIRONMENT_FILENAME, readAccessEnvironment } from '../../src/server/config/data-environment';
import { openDatabase } from '../../src/server/database/database-connection';
import * as databaseConnection from '../../src/server/database/database-connection';
import { openAccessDatabase } from '../../src/server/database/access-database';
import { assertCompatibleApplicationSchema, CURRENT_DATABASE_SCHEMA_VERSION, CUSTOMER_MIGRATION_CHECKSUM, ORDER_MIGRATION_CHECKSUM, migrateApplicationDatabase, migrateApplicationDatabaseToVersionTwoForTests } from '../../src/server/database/application-migrations';
import { STAFF_ACCESS_MIGRATION_CHECKSUM } from '../../src/server/database/migration-001-staff-access';
import { backupApplicationDatabase } from '../../src/server/database/access-backup';
import { checkDatabaseHealth } from '../../src/server/database/database-health';
import { verifyPassword } from '../../src/server/staff-access/password-hashing';
import type { DataSettings } from '../../src/server/config/data-settings';

const fixtures: ReturnType<typeof createAccessTestRoot>[] = [];
function fixture(version: 2 | 3 | 4 | 5 = 2, migrate = true) {
  const result = createAccessTestRoot({ schemaVersion: version, migrate }); fixtures.push(result); return result;
}
afterEach(() => { vi.restoreAllMocks(); for (const item of fixtures.splice(0)) item.cleanup(); });
function fileHash(filename: string) { return createHash('sha256').update(fs.readFileSync(filename)).digest('hex'); }
function legacyRows(sqlite: Database.Database) {
  const snapshot = versionTwoSnapshot(sqlite);
  snapshot.application_metadata = sqlite.prepare('SELECT singleton,dataset_id,environment,bootstrap_completed,created_at FROM application_metadata').all().map(row => JSON.stringify(row)).sort();
  snapshot.schema_migrations = sqlite.prepare('SELECT * FROM schema_migrations WHERE version<=2').all().map(row => JSON.stringify(row)).sort();
  return snapshot;
}
async function nativeMigrate(settings: DataSettings) {
  const script = `import {getDataSettings} from './src/server/config/data-settings.ts';
    import {migrateApplicationDatabase} from './src/server/database/application-migrations.ts';
    try {process.stdout.write(JSON.stringify({ok:true,result:migrateApplicationDatabase(getDataSettings())}));}
    catch(error){process.stdout.write(JSON.stringify({ok:false,code:error.code??'FAILED'}));}`;
  return new Promise<{ ok: boolean; result?: string; code?: string }>((resolve, reject) => {
    const child = spawn(process.execPath, ['--conditions=react-server', '--import', 'tsx', '--input-type=module', '-e', script], {
      cwd: settings.applicationRoot, env: { ...process.env, RS_DATA_ROOT: settings.dataRoot }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '', errors = '';
    child.stdout.on('data', (chunk: Buffer) => { output += chunk.toString(); });
    child.stderr.on('data', (chunk: Buffer) => { errors += chunk.toString(); });
    child.on('error', reject); child.on('close', code => {
      if (code !== 0) reject(new Error(errors));
      else { try { resolve(JSON.parse(output)); } catch { reject(new Error('Invalid synthetic migration result')); } }
    });
  });
}
function insertDraft(sqlite: Database.Database, actorId: string, accountId: string, kind: 'B2C' | 'B2B', extras: { contactId?: string; unitId?: string } = {}) {
  const id = randomUUID(), now = Date.now();
  sqlite.prepare("INSERT INTO orders(id,account_id,kind,lifecycle,version,contact_id,unit_id,created_at,updated_at,created_by,updated_by) VALUES(?,?,?,'Draft',1,?,?,?,?,?,?)")
    .run(id, accountId, kind, extras.contactId ?? null, extras.unitId ?? null, now, now, actorId, actorId);
  return id;
}
function insertAsset(sqlite: Database.Database, actorId: string, accountId: string, number = 'AS-000001') {
  const id = randomUUID(), now = Date.now();
  sqlite.prepare("INSERT INTO assets(id,account_id,kind,display_number,version,unit,category,description,created_at,updated_at,created_by,updated_by) VALUES(?,?,'B2C',?,1,'pair','shoes','TEST item',?,?,?,?)")
    .run(id, accountId, number, now, now, actorId, actorId);
  return id;
}
function insertItem(sqlite: Database.Database, orderId: string, assetId: string | null = null, position = 1, quantity = 1, mode = assetId ? 'existing' : 'group', dueDate: string | null = null) {
  const id = randomUUID(), now = Date.now();
  sqlite.prepare("INSERT INTO order_items(id,order_id,position,mode,unit,quantity,asset_id,identity_confirmed,category,description,due_date,version,created_at,updated_at) VALUES(?,?,?,?,'pair',?,?,?,'shoes','TEST item',?,1,?,?)")
    .run(id, orderId, position, mode, quantity, assetId, assetId ? 1 : 0, dueDate, now, now);
  return id;
}
function insertLot(sqlite: Database.Database, actorId: string, orderId: string, itemId: string, assetId: string | null, quantity = 1) {
  const id = randomUUID();
  sqlite.prepare("INSERT INTO work_lots(id,order_id,order_item_id,asset_id,mode,unit,quantity,lifecycle,created_at,created_by) VALUES(?,?,?,?,?,'pair',?,'Registered',?,?)")
    .run(id, orderId, itemId, assetId, assetId ? 'individual' : 'group', quantity, Date.now(), actorId);
  return id;
}

describe('schema-three additive order migration', () => {
  it('freezes migrations one/two and upgrades an empty v2 without seeding business data', () => {
    expect(STAFF_ACCESS_MIGRATION_CHECKSUM).toBe('b3128e90b788f1de7ec84bc6e2152710a3a7d47caf40cd9d8e8ee1e5fea171c3');
    expect(CUSTOMER_MIGRATION_CHECKSUM).toBe('6426effd9d79e3b212b6fe5f5327e73718efacc224038ba228ef013312fa1a0d');
    expect(ORDER_MIGRATION_CHECKSUM).toMatch(/^[a-f0-9]{64}$/); expect(CURRENT_DATABASE_SCHEMA_VERSION).toBe(41);
    const { settings } = fixture();
    expect(() => openAccessDatabase(settings)).toThrowError(expect.objectContaining({ code: 'SCHEMA_INCOMPATIBLE' }));
    expect(migrateApplicationDatabase(settings)).toBe('created'); expect(migrateApplicationDatabase(settings)).toBe('existing');
    const connection = openAccessDatabase(settings);
    try {
      expect(connection.sqlite.prepare('SELECT version FROM schema_migrations ORDER BY version').all()).toEqual([{ version: 1 }, { version: 2 }, { version: 3 }, { version: 4 }, { version: 5 }, { version: 6 }, { version: 7 }, { version: 8 }, { version: 9 }, { version: 10 }, { version: 11 }, { version: 12 }, { version: 13 }, { version: 14 }, { version: 15 }, { version: 16 }, { version: 17 }, { version: 18 }, { version: 19 }, { version: 20 }, { version: 21 }, { version: 22 }, { version: 23 }, { version: 24 }, { version: 25 }, { version: 26 }, { version: 27 }, { version: 28 }, { version: 29 }, { version: 30 }, { version: 31 }, { version: 32 }, { version: 33 }, { version: 34 }, { version: 35 }, { version: 36 }, { version: 37 }, { version: 38 }, { version: 39 }, { version: 40 }, { version: 41 }]);
      expect(connection.sqlite.prepare("SELECT COUNT(*) AS total FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").get()).toEqual({ total: 100 });
      for (const table of ['employee_accounts', 'customer_accounts', 'orders', 'assets', 'work_lots', 'order_commands', 'order_events']) {
        expect(connection.sqlite.prepare(`SELECT COUNT(*) AS total FROM ${table}`).get()).toEqual({ total: 0 });
      }
      expect(connection.sqlite.prepare('SELECT * FROM order_number_counters').all()).toEqual([{ scope: 'asset', next_value: 1 }]);
    } finally { connection.close(); }
  });

  it('preserves every populated v2 row, credentials, metadata, counter, archive, receipt and applied record', async () => {
    const { settings, root } = fixture(); const owner = await seedVersionTwoStorage(settings);
    const marker = fs.readFileSync(path.join(root, ACCESS_ENVIRONMENT_FILENAME));
    const before = openDatabase(settings), previous = legacyRows(before.sqlite);
    for (const table of VERSION_TWO_TABLES) expect(before.sqlite.prepare<[], { total: number }>(`SELECT COUNT(*) AS total FROM ${table}`).get()!.total).toBeGreaterThan(0);
    const metadataSql = before.sqlite.prepare("SELECT sql FROM sqlite_schema WHERE name='application_metadata'").get(); before.close();
    expect(migrateApplicationDatabase(settings)).toBe('created'); expect(migrateApplicationDatabase(settings)).toBe('existing');
    const after = openAccessDatabase(settings);
    try {
      expect(legacyRows(after.sqlite)).toEqual(previous);
      expect(after.sqlite.prepare("SELECT sql FROM sqlite_schema WHERE name='application_metadata'").get()).toEqual(metadataSql);
      expect(after.sqlite.prepare('SELECT schema_version FROM application_metadata').get()).toEqual({ schema_version: 41 });
      expect(after.sqlite.prepare<[string], { password_hash: string }>('SELECT password_hash FROM password_credentials WHERE employee_id=?').get(owner.actorId)!.password_hash).toBe(owner.passwordHash);
      expect(await verifyPassword(owner.passwordHash, owner.password)).toBe(true);
      expect(after.sqlite.pragma('integrity_check', { simple: true })).toBe('ok'); expect(after.sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally { after.close(); }
    expect(fs.readFileSync(path.join(root, ACCESS_ENVIRONMENT_FILENAME))).toEqual(marker); expect(checkDatabaseHealth(settings)).toBe(true);
  });

  it('backs up committed live v2 WAL, verifies an isolated restore and leaves source connections intact', async () => {
    const { settings } = fixture(); await seedVersionTwoStorage(settings);
    const writer = openDatabase(settings);
    try {
      writer.sqlite.pragma('wal_autocheckpoint=0');
      writer.sqlite.prepare("INSERT INTO access_rate_buckets(id,window_started_at,attempts,updated_at) VALUES('TEST Stage05 WAL',1,1,1)").run();
      const previous = versionTwoSnapshot(writer.sqlite);
      expect(fs.statSync(`${settings.databasePath}-wal`).size).toBeGreaterThan(0);
      const backup = await backupApplicationDatabase(settings); expect(backup.restoreVerified).toBe(true); expect(backup.schemaVersion).toBe(2);
      expect(fileHash(backup.backupPath)).toBe(backup.sha256);
      const restored = new Database(backup.backupPath, { readonly: true, fileMustExist: true });
      try {
        restored.pragma('query_only=ON'); restored.pragma('foreign_keys=ON'); restored.pragma('trusted_schema=OFF');
        expect(assertCompatibleApplicationSchema(restored, readAccessEnvironment(settings))).toBe(2);
        expect(versionTwoSnapshot(restored)).toEqual(previous); expect(restored.pragma('integrity_check', { simple: true })).toBe('ok');
        expect(restored.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      } finally { restored.close(); }
      expect(versionTwoSnapshot(writer.sqlite)).toEqual(previous); expect(writer.sqlite.pragma('journal_mode', { simple: true })).toBe('wal');
    } finally { writer.close(); }
  });

  it('rolls back actual native SQLITE_FULL after metadata version update without losing any v2 row', async () => {
    const { settings } = fixture(); await seedVersionTwoStorage(settings);
    const reader = openDatabase(settings), previous = versionTwoSnapshot(reader.sqlite); reader.close();
    const realOpen = databaseConnection.openDatabase; let versionUpdated = false, nativeFull = false;
    vi.spyOn(databaseConnection, 'openDatabase').mockImplementation(input => {
      const connection = realOpen(input), sqlite = connection.sqlite;
      const pages = sqlite.pragma('page_count', { simple: true }); if (typeof pages !== 'number') throw new Error('Expected native page count');
      sqlite.pragma(`max_page_count=${pages}`); const realExec = sqlite.exec.bind(sqlite);
      vi.spyOn(sqlite, 'exec').mockImplementation(sql => {
        try {
          if (sql.includes('CREATE TABLE orders')) {
            // Execute the exact leading v3 metadata statement, then real DDL under SQLite's page limit.
            const index = sql.indexOf('CREATE TABLE orders'); realExec(sql.slice(0, index));
            versionUpdated = sqlite.prepare<[], { schema_version: number }>('SELECT schema_version FROM application_metadata').get()?.schema_version === 3;
            return realExec(sql.slice(index));
          }
          return realExec(sql);
        } catch (error) {
          if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'SQLITE_FULL') nativeFull = true;
          throw error;
        }
      }); return connection;
    });
    expect(() => migrateApplicationDatabase(settings)).toThrowError(expect.objectContaining({ code: 'STORAGE_UNAVAILABLE' }));
    vi.restoreAllMocks(); expect(versionUpdated).toBe(true); expect(nativeFull).toBe(true);
    const after = openDatabase(settings);
    try {
      expect(versionTwoSnapshot(after.sqlite)).toEqual(previous); expect(after.sqlite.pragma('user_version', { simple: true })).toBe(2);
      expect(after.sqlite.prepare("SELECT name FROM sqlite_schema WHERE name IN ('orders','assets','order_items')").all()).toEqual([]);
      expect(assertCompatibleApplicationSchema(after.sqlite, readAccessEnvironment(settings))).toBe(2);
      expect(after.sqlite.pragma('integrity_check', { simple: true })).toBe('ok'); expect(after.sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally { after.close(); }
    expect(migrateApplicationDatabase(settings)).toBe('created');
  });

  it('serializes two native v2 upgrade processes, preserving previous rows and a single migration-three record', async () => {
    const { settings } = fixture(); await seedVersionTwoStorage(settings);
    const before = openDatabase(settings), previous = legacyRows(before.sqlite); before.close();
    const results = await Promise.all([nativeMigrate(settings), nativeMigrate(settings)]);
    expect(results.every(result => result.ok)).toBe(true); expect(results.map(result => result.result).sort()).toEqual(['created', 'existing']);
    const after = openAccessDatabase(settings);
    try { expect(legacyRows(after.sqlite)).toEqual(previous); expect(after.sqlite.prepare('SELECT COUNT(*) AS total FROM schema_migrations WHERE version=3').get()).toEqual({ total: 1 }); }
    finally { after.close(); }
  });

  it('limits frozen-v2 fixture creation to phase-zero test environments and never downgrades', () => {
    const { settings, root } = fixture(2, false);
    expect(migrateApplicationDatabaseToVersionTwoForTests(settings)).toBe('created');
    expect(() => migrateApplicationDatabaseToVersionTwoForTests(settings)).toThrow();
    expect(migrateApplicationDatabase(settings)).toBe('created'); const before = fileHash(settings.databasePath);
    expect(() => migrateApplicationDatabaseToVersionTwoForTests(settings)).toThrow(); expect(fileHash(settings.databasePath)).toBe(before);
    const markerPath = path.join(root, ACCESS_ENVIRONMENT_FILENAME), marker = JSON.parse(fs.readFileSync(markerPath, 'utf8'));
    fs.writeFileSync(markerPath, JSON.stringify({ ...marker, environment: 'development' }));
    expect(() => migrateApplicationDatabaseToVersionTwoForTests(settings)).toThrow(); expect(fileHash(settings.databasePath)).toBe(before);
    fs.writeFileSync(markerPath, JSON.stringify({ ...marker, environment: 'production' }));
    expect(() => migrateApplicationDatabase(settings)).toThrow(); expect(fileHash(settings.databasePath)).toBe(before);
  });

  it('imports the upgrade CLI without reads/writes and refuses an explicit test-dataset maintenance run', () => {
    const { settings } = fixture(); const before = fileHash(settings.databasePath);
    const imported = spawnSync(process.execPath, ['--conditions=react-server', '--import', 'tsx', '--input-type=module', '-e',
      "await import('./scripts/upgrade-order-workspace.ts');"], {
      cwd: settings.applicationRoot, env: { ...process.env, RS_DATA_ROOT: settings.dataRoot }, encoding: 'utf8',
    });
    expect(imported.status).toBe(0); expect(imported.stdout).toBe(''); expect(imported.stderr).toBe('');
    expect(fileHash(settings.databasePath)).toBe(before);
    const attempted = spawnSync(process.execPath, ['--conditions=react-server', '--import', 'tsx', 'scripts/upgrade-order-workspace.ts'], {
      cwd: settings.applicationRoot, env: { ...process.env, RS_DATA_ROOT: settings.dataRoot }, encoding: 'utf8',
    });
    expect(attempted.status).toBe(1); expect(attempted.stderr).toContain('Order upgrade could not be verified');
    expect(attempted.stdout).not.toContain(settings.dataRoot); expect(attempted.stderr).not.toContain(settings.dataRoot);
    expect(fileHash(settings.databasePath)).toBe(before);
  });

  it.each(['unknown-table', 'unknown-view', 'unknown-trigger', 'missing-index', 'missing-trigger', 'checksum-two', 'checksum-three', 'ahead'])('fails closed for latest %s without changing source bytes', async kind => {
    const { settings } = fixture(); await seedVersionTwoStorage(settings); migrateApplicationDatabase(settings);
    const connection = openAccessDatabase(settings);
    if (kind === 'unknown-table') connection.sqlite.exec('CREATE TABLE unexpected_order_data(id TEXT) STRICT');
    if (kind === 'unknown-view') connection.sqlite.exec('CREATE VIEW unexpected_order_view AS SELECT id FROM orders');
    if (kind === 'unknown-trigger') connection.sqlite.exec('CREATE TRIGGER unexpected_order_trigger AFTER INSERT ON orders BEGIN SELECT 1; END;');
    if (kind === 'missing-index') connection.sqlite.exec('DROP INDEX orders_account_time');
    if (kind === 'missing-trigger') connection.sqlite.exec('DROP TRIGGER orders_registration_composition');
    if (kind === 'checksum-two') connection.sqlite.prepare('UPDATE schema_migrations SET checksum=? WHERE version=2').run('x'.repeat(64));
    if (kind === 'checksum-three') connection.sqlite.prepare('UPDATE schema_migrations SET checksum=? WHERE version=3').run('x'.repeat(64));
    if (kind === 'ahead') connection.sqlite.pragma(`user_version=${CURRENT_DATABASE_SCHEMA_VERSION+1}`); connection.close();
    const before = fileHash(settings.databasePath);
    expect(() => openAccessDatabase(settings)).toThrowError(expect.objectContaining({ code: 'SCHEMA_INCOMPATIBLE' }));
    expect(() => migrateApplicationDatabase(settings)).toThrow(); expect(checkDatabaseHealth(settings)).toBe(false);
    expect(fileHash(settings.databasePath)).toBe(before);
  });

  it.each(['missing', 'corrupt', 'dataset-mismatch'])('never replaces a %s database during access or upgrade', kind => {
    const { settings, root } = fixture(4);
    if (kind === 'missing') fs.unlinkSync(settings.databasePath);
    if (kind === 'corrupt') fs.writeFileSync(settings.databasePath, 'TEST not a SQLite database');
    if (kind === 'dataset-mismatch') {
      const markerPath = path.join(root, ACCESS_ENVIRONMENT_FILENAME), marker = JSON.parse(fs.readFileSync(markerPath, 'utf8'));
      fs.writeFileSync(markerPath, JSON.stringify({ ...marker, datasetId: randomUUID() }));
    }
    const exists = fs.existsSync(settings.databasePath), before = exists ? fs.readFileSync(settings.databasePath) : null;
    expect(() => openAccessDatabase(settings)).toThrow(); expect(() => migrateApplicationDatabase(settings)).toThrow();
    expect(checkDatabaseHealth(settings)).toBe(false); expect(fs.existsSync(settings.databasePath)).toBe(exists);
    if (before) expect(fs.readFileSync(settings.databasePath)).toEqual(before);
  });
});

describe('database ownership, composition and permanent identity guards', () => {
  it('rejects foreign nested IDs and assets, duplicate AS, mixed composition and impossible dates', async () => {
    const { settings } = fixture(); const owner = await seedVersionTwoStorage(settings); migrateApplicationDatabase(settings);
    const connection = openAccessDatabase(settings), sqlite = connection.sqlite;
    try {
      expect(() => insertDraft(sqlite, owner.actorId, owner.foreignOrganizationId, 'B2B', { contactId: owner.contactId })).toThrow();
      expect(() => insertDraft(sqlite, owner.actorId, owner.foreignOrganizationId, 'B2B', { unitId: owner.unitId })).toThrow();
      const ownOrder = insertDraft(sqlite, owner.actorId, owner.customerId, 'B2C');
      const foreignOrder = insertDraft(sqlite, owner.actorId, owner.archivedCustomerId, 'B2C');
      const asset = insertAsset(sqlite, owner.actorId, owner.customerId);
      expect(() => insertItem(sqlite, foreignOrder, asset)).toThrow();
      const item = insertItem(sqlite, ownOrder, asset);
      expect(() => insertItem(sqlite, ownOrder, asset, 2)).toThrow();
      expect(() => insertLot(sqlite, owner.actorId, foreignOrder, item, asset)).toThrow();
      expect(() => insertLot(sqlite, owner.actorId, ownOrder, item, asset, 2)).toThrow();
      expect(() => insertItem(sqlite, ownOrder, null, 2, 0)).toThrow();
      expect(() => insertItem(sqlite, ownOrder, null, 2, 1, 'group', '2026-02-30')).toThrow();
      expect(() => insertItem(sqlite, ownOrder, null, 2, 1, 'group', '2026-13-01')).toThrow();
      insertItem(sqlite, ownOrder, null, 2, 30, 'group', '2028-02-29');
      const groupId = sqlite.prepare<[string], { id: string }>('SELECT id FROM order_items WHERE order_id=? AND position=2').get(ownOrder)!.id;
      expect(() => insertLot(sqlite, owner.actorId, ownOrder, groupId, asset, 30)).toThrow();
      expect(sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally { connection.close(); }
  });

  it('requires one matching lot and active hold per individual at registration and freezes accepted snapshots', async () => {
    const { settings } = fixture(); const owner = await seedVersionTwoStorage(settings); migrateApplicationDatabase(settings);
    const connection = openAccessDatabase(settings), sqlite = connection.sqlite;
    try {
      const order = insertDraft(sqlite, owner.actorId, owner.customerId, 'B2C'), asset = insertAsset(sqlite, owner.actorId, owner.customerId, 'AS-1000000');
      const item = insertItem(sqlite, order, asset), now = Date.now();
      const register = () => sqlite.prepare("UPDATE orders SET lifecycle='Registered',display_number='RS-2026-C-10000',version=2,customer_snapshot_json=?,registered_at=?,registered_by=? WHERE id=?")
        .run(JSON.stringify({ displayName: 'TEST frozen' }), now, owner.actorId, order);
      expect(register).toThrow(); const lot = insertLot(sqlite, owner.actorId, order, item, asset); expect(register).toThrow();
      sqlite.prepare('INSERT INTO active_asset_visits(asset_id,order_id,work_lot_id,started_at) VALUES(?,?,?,?)').run(asset, order, lot, now); register();
      expect(() => sqlite.prepare("UPDATE order_items SET description='changed' WHERE id=?").run(item)).toThrow();
      expect(() => sqlite.prepare("UPDATE orders SET notes='changed' WHERE id=?").run(order)).toThrow();
      expect(() => sqlite.prepare("UPDATE orders SET lifecycle='HandedOver' WHERE id=?").run(order)).toThrow();
      expect(() => sqlite.prepare('DELETE FROM active_asset_visits WHERE asset_id=?').run(asset)).toThrow();
      const secondOrder = insertDraft(sqlite, owner.actorId, owner.customerId, 'B2C'), secondItem = insertItem(sqlite, secondOrder, asset), secondLot = insertLot(sqlite, owner.actorId, secondOrder, secondItem, asset);
      expect(() => sqlite.prepare('INSERT INTO active_asset_visits(asset_id,order_id,work_lot_id,started_at) VALUES(?,?,?,?)').run(asset, secondOrder, secondLot, now)).toThrow();
      expect(sqlite.prepare('SELECT COUNT(*) AS total FROM active_asset_visits WHERE asset_id=?').get(asset)).toEqual({ total: 1 });
      expect(sqlite.prepare('SELECT display_number FROM assets WHERE id=?').get(asset)).toEqual({ display_number: 'AS-1000000' });
      expect(sqlite.prepare('SELECT display_number FROM orders WHERE id=?').get(order)).toEqual({ display_number: 'RS-2026-C-10000' });
      expect(() => sqlite.prepare("INSERT INTO order_number_counters(scope,next_value) VALUES('order:2026:Z',1)").run()).toThrow();
      expect(() => sqlite.prepare("UPDATE order_number_counters SET next_value=9007199254740992 WHERE scope='asset'").run()).toThrow();
      expect(sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally { connection.close(); }
  });
});
