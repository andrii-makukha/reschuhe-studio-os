import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DataSettings } from '../../src/server/config/data-settings';
import { ACCESS_ENVIRONMENT_FILENAME, readAccessEnvironment } from '../../src/server/config/data-environment';
import { createAccessTestRoot } from '../support/access-test-root';
import { openDatabase } from '../../src/server/database/database-connection';
import * as databaseConnection from '../../src/server/database/database-connection';
import { openAccessDatabase } from '../../src/server/database/access-database';
import { STAFF_ACCESS_MIGRATION_CHECKSUM } from '../../src/server/database/access-migrations';
import { assertCompatibleApplicationSchema, CURRENT_DATABASE_SCHEMA_VERSION, migrateApplicationDatabase, migrateApplicationDatabaseToVersionOneForTests } from '../../src/server/database/application-migrations';
import { backupApplicationDatabase } from '../../src/server/database/access-backup';
import { checkDatabaseHealth } from '../../src/server/database/database-health';
import { hashPassword, verifyPassword } from '../../src/server/staff-access/password-hashing';
import { createStaffAccess } from '../../src/server/staff-access/staff-access-service';

const fixtures: ReturnType<typeof createAccessTestRoot>[] = [];
function fixture(schemaVersion: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20 | 21 | 22 | 23 | 24 | 25 | 26 | 27 | 28 | 29 | 30 | 31 | 32 | 33 | 34 | 35 | 36 | 37 | 38 | 39 | 40 | 41 = 41, migrate = true) {
  const result = createAccessTestRoot({ schemaVersion, migrate });
  fixtures.push(result);
  return result;
}
afterEach(() => { for (const item of fixtures.splice(0)) item.cleanup(); });
const staffTables = ['employee_accounts', 'password_credentials', 'employee_roles', 'employee_sessions',
  'access_rate_buckets', 'access_hash_leases', 'access_security_events', 'access_commands'] as const;
function staffFingerprint(sqlite: Database.Database): string {
  const snapshot = staffTables.map(table => {
    const rows = sqlite.prepare(`SELECT * FROM ${table}`).all().map(row => JSON.stringify(row)).sort();
    return [table, rows];
  });
  return createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
}
function fileHash(filename: string) { return createHash('sha256').update(fs.readFileSync(filename)).digest('hex'); }
async function seedOwner(settings: DataSettings) {
  const id = randomUUID(), token = randomBytes(32).toString('base64url'), password = randomBytes(32).toString('base64url');
  const runtimeInstanceId = randomUUID(), sessionId = randomUUID(), login = `legacy-${randomUUID().slice(0, 12)}`;
  const hash = await hashPassword(password), now = Date.now();
  const environment = readAccessEnvironment(settings);
  const connection = openDatabase(settings);
  try {
    connection.sqlite.transaction(() => {
      connection.sqlite.prepare("INSERT INTO employee_accounts(id,login,display_name,locale,active,version,auth_version,created_at,updated_at) VALUES(?,?,?,'ru',1,3,5,?,?)").run(id, login, 'TEST preserved owner', now - 1000, now);
      connection.sqlite.prepare('INSERT INTO password_credentials(employee_id,password_hash,version,must_change,changed_at) VALUES(?,?,2,0,?)').run(id, hash, now);
      for (const role of ['Admin', 'Management']) connection.sqlite.prepare('INSERT INTO employee_roles(employee_id,role) VALUES(?,?)').run(id, role);
      connection.sqlite.prepare('INSERT INTO employee_sessions(id,token_hash,employee_id,dataset_id,runtime_instance_id,auth_version,issued_at,last_activity_at,absolute_expires_at,idle_expires_at,reauthenticated_at,revoked_at) VALUES(?,?,?,?,?,5,?,?,?,?,?,NULL)')
        .run(sessionId, createHash('sha256').update(token).digest('hex'), id, environment.datasetId, runtimeInstanceId, now, now, now + 8 * 60 * 60_000, now + 15 * 60_000, now);
      connection.sqlite.prepare('INSERT INTO access_security_events(id,occurred_at,event,actor_id,target_id,reason) VALUES(?,?,?,?,?,?)').run(randomUUID(), now, 'TESTPreservedEvent', id, id, 'CONFIRMED');
      connection.sqlite.prepare('INSERT INTO access_commands(actor_id,operation,command_id,payload_digest,secret_verifier,response_json,created_at) VALUES(?,?,?,?,NULL,?,?)').run(id, 'profile', randomUUID(), 'a'.repeat(64), 'null', now);
      connection.sqlite.prepare('INSERT INTO access_rate_buckets(id,window_started_at,attempts,updated_at) VALUES(?,?,1,?)').run('TEST-preserved-rate', now, now);
      connection.sqlite.prepare('INSERT INTO access_hash_leases(id,runtime_instance_id,started_at,expires_at) VALUES(?,?,?,?)').run(randomUUID(), runtimeInstanceId, now, now + 30_000);
      connection.sqlite.exec('UPDATE application_metadata SET bootstrap_completed=1 WHERE singleton=1');
    }).immediate();
  } finally { connection.close(); }
  return { id, token, password, runtimeInstanceId, sessionId, login };
}
function createCustomer(sqlite: Database.Database, actorId: string, kind: 'B2C' | 'B2B') {
  const id = randomUUID(), now = Date.now();
  const sequence = sqlite.prepare<[string], { value: number }>('UPDATE customer_sequences SET next_value=next_value+1 WHERE kind=? RETURNING next_value-1 AS value').get(kind)!;
  const number = `${kind === 'B2C' ? 'K' : 'ORG'}-${String(sequence.value).padStart(6, '0')}`;
  sqlite.prepare('INSERT INTO customer_accounts(id,kind,display_number,status,version,private_customer_id,organization_id,name_search,name_sort,created_at,updated_at,created_by,updated_by) VALUES(?,?,?,\'active\',1,?,?,?, ?,?,?,?,?)')
    .run(id, kind, number, kind === 'B2C' ? id : null, kind === 'B2B' ? id : null, 'test synthetic customer', 'test synthetic customer', now, now, actorId, actorId);
  if (kind === 'B2C') sqlite.prepare('INSERT INTO private_customers(account_id,display_name) VALUES(?,?)').run(id, 'TEST synthetic customer');
  else sqlite.prepare('INSERT INTO organizations(account_id,name) VALUES(?,?)').run(id, 'TEST synthetic organization');
  return { id, number };
}
function createUnit(sqlite: Database.Database, orgId: string, actorId: string, parentId: string | null = null) {
  const id = randomUUID(), now = Date.now();
  sqlite.prepare("INSERT INTO organization_units(id,organization_id,parent_id,name,name_search,status,version,created_at,updated_at,created_by,updated_by) VALUES(?,?,?,'TEST unit','test unit','active',1,?,?,?,?)")
    .run(id, orgId, parentId, now, now, actorId, actorId);
  return id;
}
function createContact(sqlite: Database.Database, orgId: string, actorId: string, unitId: string | null = null) {
  const id = randomUUID(), now = Date.now();
  sqlite.prepare("INSERT INTO organization_contacts(id,organization_id,unit_id,display_name,name_search,status,version,created_at,updated_at,created_by,updated_by) VALUES(?,?,?,'TEST contact','test contact','active',1,?,?,?,?)")
    .run(id, orgId, unitId, now, now, actorId, actorId);
  return id;
}
async function nativeProcess(settings: DataSettings, input: Record<string, string>) {
  const script = `
    import {randomUUID} from 'node:crypto';
    import {getDataSettings} from './src/server/config/data-settings.ts';
    import {openAccessDatabase} from './src/server/database/access-database.ts';
    const input=JSON.parse(process.env.RS_NATIVE_CUSTOMER_TEST_INPUT),connection=openAccessDatabase(getDataSettings());
    try {
      const result=connection.sqlite.transaction(()=>{
        if(input.operation==='reparent') {
          connection.sqlite.prepare('UPDATE organization_units SET parent_id=?,version=version+1 WHERE id=?').run(input.parent,input.id);
          return {};
        }
        const kind=input.kind,id=randomUUID(),now=Date.now();
        const {value}=connection.sqlite.prepare('UPDATE customer_sequences SET next_value=next_value+1 WHERE kind=? RETURNING next_value-1 AS value').get(kind);
        const number=(kind==='B2C'?'K':'ORG')+'-'+String(value).padStart(6,'0');
        connection.sqlite.prepare("INSERT INTO customer_accounts(id,kind,display_number,status,version,private_customer_id,organization_id,name_search,name_sort,created_at,updated_at,created_by,updated_by) VALUES(?,?,?,'active',1,?,?,'test concurrent','test concurrent',?,?,?,?)").run(id,kind,number,kind==='B2C'?id:null,kind==='B2B'?id:null,now,now,input.actor,input.actor);
        if(kind==='B2C') connection.sqlite.prepare("INSERT INTO private_customers(account_id,display_name) VALUES(?,'TEST concurrent')").run(id);
        else connection.sqlite.prepare("INSERT INTO organizations(account_id,name) VALUES(?,'TEST concurrent')").run(id);
        return {id,number};
      }).immediate();
      process.stdout.write(JSON.stringify({ok:true,...result}));
    } catch(error) {process.stdout.write(JSON.stringify({ok:false,code:error.code??'FAILED'}));}
    finally {connection.close();}
  `;
  return new Promise<{ ok: boolean; number?: string; id?: string; code?: string }>((resolve, reject) => {
    const child = spawn(process.execPath, ['--conditions=react-server', '--import', 'tsx', '--input-type=module', '-e', script], {
      cwd: settings.applicationRoot, env: { ...process.env, RS_DATA_ROOT: settings.dataRoot, RS_NATIVE_CUSTOMER_TEST_INPUT: JSON.stringify(input) }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '', errors = '';
    child.stdout.on('data', (chunk: Buffer) => { output += chunk.toString(); });
    child.stderr.on('data', (chunk: Buffer) => { errors += chunk.toString(); });
    child.on('error', reject);
    child.on('close', code => {
      if (code !== 0) reject(new Error(errors));
      else { try { resolve(JSON.parse(output)); } catch { reject(new Error('Invalid synthetic process result')); } }
    });
  });
}

describe('unified version-one to version-two migration', () => {
  it('keeps the already-applied version-one SQL checksum frozen', () => {
    expect(STAFF_ACCESS_MIGRATION_CHECKSUM).toBe('b3128e90b788f1de7ec84bc6e2152710a3a7d47caf40cd9d8e8ee1e5fea171c3');
  });

  it('preserves an existing owner, password, roles, RU, active session and every staff table', async () => {
    const { settings, root } = fixture(1);
    const owner = await seedOwner(settings);
    const marker = fs.readFileSync(path.join(root, ACCESS_ENVIRONMENT_FILENAME));
    const before = openDatabase(settings);
    const digest = staffFingerprint(before.sqlite);
    const metadata = before.sqlite.prepare('SELECT dataset_id,environment,bootstrap_completed,created_at FROM application_metadata').get();
    const firstMigration = before.sqlite.prepare('SELECT * FROM schema_migrations WHERE version=1').get();
    before.close();
    expect(() => openAccessDatabase(settings)).toThrowError(expect.objectContaining({ code: 'SCHEMA_INCOMPATIBLE' }));
    expect(migrateApplicationDatabase(settings)).toBe('created');
    expect(migrateApplicationDatabase(settings)).toBe('existing');
    const after = openAccessDatabase(settings);
    try {
      expect(staffFingerprint(after.sqlite)).toBe(digest);
      expect(after.sqlite.prepare('SELECT dataset_id,environment,bootstrap_completed,created_at FROM application_metadata').get()).toEqual(metadata);
      expect(after.sqlite.prepare('SELECT * FROM schema_migrations WHERE version=1').get()).toEqual(firstMigration);
      expect(after.sqlite.pragma('user_version', { simple: true })).toBe(41);
      expect(after.sqlite.prepare('SELECT schema_version FROM application_metadata').get()).toEqual({ schema_version: 41 });
      expect(after.sqlite.prepare("SELECT name FROM sqlite_schema WHERE name='application_metadata_next'").get()).toBeUndefined();
      expect(after.sqlite.prepare("SELECT COUNT(*) AS total FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").get()).toEqual({ total: 100 });
      expect(after.sqlite.pragma('integrity_check', { simple: true })).toBe('ok');
      expect(after.sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      const credential = after.sqlite.prepare<[string], { password_hash: string }>('SELECT password_hash FROM password_credentials WHERE employee_id=?').get(owner.id)!;
      expect(await verifyPassword(credential.password_hash, owner.password)).toBe(true);
    } finally { after.close(); }
    expect(fs.readFileSync(path.join(root, ACCESS_ENVIRONMENT_FILENAME))).toEqual(marker);
    const service = createStaffAccess(settings, { runtimeInstanceId: owner.runtimeInstanceId });
    const session = service.getSession(owner.token)!;
    expect(session.contextId).toBe(owner.sessionId);
    expect(session.employee.id).toBe(owner.id);
    expect(session.employee.locale).toBe('ru');
    expect([...session.employee.roles].sort()).toEqual(['Admin', 'Management']);
    expect(service.getSetupState().bootstrapped).toBe(true);
    expect(checkDatabaseHealth(settings)).toBe(true);
  });

  it('upgrades an unbootstrapped version-one fixture without seeding an account', () => {
    const { settings } = fixture(1);
    expect(migrateApplicationDatabase(settings)).toBe('created');
    const connection = openAccessDatabase(settings);
    try {
      expect(connection.sqlite.prepare('SELECT bootstrap_completed FROM application_metadata').get()).toEqual({ bootstrap_completed: 0 });
      for (const table of ['employee_accounts', 'employee_sessions', 'customer_accounts', 'customer_events', 'customer_commands']) {
        expect(connection.sqlite.prepare(`SELECT COUNT(*) AS total FROM ${table}`).get()).toEqual({ total: 0 });
      }
    } finally { connection.close(); }
  });

  it('rolls back a real SQLite_FULL after metadata replacement without altering the existing owner', async () => {
    const { settings } = fixture(1);
    await seedOwner(settings);
    const before = openDatabase(settings);
    const staff = staffFingerprint(before.sqlite);
    const originalMetadataSql = before.sqlite.prepare("SELECT sql FROM sqlite_schema WHERE name='application_metadata'").get();
    const metadata = before.sqlite.prepare('SELECT * FROM application_metadata').get();
    before.close();
    const realOpen = databaseConnection.openDatabase;
    let replacedMetadata = false, nativeFull = false;
    // Only admission of the real native writer is instrumented; every SQL operation is real SQLite.
    const factory = vi.spyOn(databaseConnection, 'openDatabase').mockImplementation(input => {
      const connection = realOpen(input), sqlite = connection.sqlite;
      const pages = sqlite.pragma('page_count', { simple: true });
      if (typeof pages !== 'number') throw new Error('Expected native page count');
      sqlite.pragma(`max_page_count=${pages + 1}`);
      const realExec = sqlite.exec.bind(sqlite);
      vi.spyOn(sqlite, 'exec').mockImplementation(sql => {
        try {
          if (sql.includes('CREATE TABLE customer_accounts')) {
            const current = sqlite.prepare<[], { schema_version: number }>('SELECT schema_version FROM application_metadata').get();
            replacedMetadata = current?.schema_version === 2;
          }
          return realExec(sql);
        } catch (error) {
          if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'SQLITE_FULL') nativeFull = true;
          throw error;
        }
      });
      return connection;
    });
    try {
      expect(() => migrateApplicationDatabase(settings)).toThrowError(expect.objectContaining({ code: 'STORAGE_UNAVAILABLE' }));
    } finally { factory.mockRestore(); }
    expect(replacedMetadata).toBe(true); expect(nativeFull).toBe(true);
    const after = openDatabase(settings);
    try {
      expect(after.sqlite.pragma('user_version', { simple: true })).toBe(1);
      expect(staffFingerprint(after.sqlite)).toBe(staff);
      expect(after.sqlite.prepare('SELECT * FROM application_metadata').get()).toEqual(metadata);
      expect(after.sqlite.prepare("SELECT sql FROM sqlite_schema WHERE name='application_metadata'").get()).toEqual(originalMetadataSql);
      expect(after.sqlite.prepare('SELECT COUNT(*) AS total FROM schema_migrations').get()).toEqual({ total: 1 });
      expect(after.sqlite.prepare("SELECT name FROM sqlite_schema WHERE name='customer_accounts' OR name='application_metadata_next'").all()).toEqual([]);
      expect(after.sqlite.pragma('integrity_check', { simple: true })).toBe('ok');
      expect(after.sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally { after.close(); }
    expect(migrateApplicationDatabase(settings)).toBe('created');
  });

  it('limits the legacy fixture helper to test phase zero and never downgrades', () => {
    const { settings } = fixture(2, false);
    expect(migrateApplicationDatabaseToVersionOneForTests(settings)).toBe('created');
    expect(() => migrateApplicationDatabaseToVersionOneForTests(settings)).toThrow();
    expect(migrateApplicationDatabase(settings)).toBe('created');
    const before = fileHash(settings.databasePath);
    expect(() => migrateApplicationDatabaseToVersionOneForTests(settings)).toThrow();
    expect(fileHash(settings.databasePath)).toBe(before);
  });

  it('verifies a legacy owner backup including committed WAL before upgrading anything', async () => {
    const { settings } = fixture(1);
    await seedOwner(settings);
    const writer = openDatabase(settings);
    try {
      writer.sqlite.pragma('wal_autocheckpoint=0');
      writer.sqlite.prepare("INSERT INTO access_rate_buckets(id,window_started_at,attempts,updated_at) VALUES('TEST committed WAL',1,1,1)").run();
      const expected = staffFingerprint(writer.sqlite);
      expect(fs.statSync(`${settings.databasePath}-wal`).size).toBeGreaterThan(0);
      const result = await backupApplicationDatabase(settings);
      expect(result.schemaVersion).toBe(1); expect(result.restoreVerified).toBe(true);
      expect(fileHash(result.backupPath)).toBe(result.sha256);
      const snapshot = new Database(result.backupPath, { readonly: true, fileMustExist: true });
      try {
        snapshot.pragma('foreign_keys=ON'); snapshot.pragma('trusted_schema=OFF'); snapshot.pragma('query_only=ON');
        expect(assertCompatibleApplicationSchema(snapshot, readAccessEnvironment(settings))).toBe(1);
        expect(staffFingerprint(snapshot)).toBe(expected);
        expect(snapshot.pragma('integrity_check', { simple: true })).toBe('ok');
        expect(snapshot.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      } finally { snapshot.close(); }
      expect(writer.sqlite.pragma('user_version', { simple: true })).toBe(1);
      expect(staffFingerprint(writer.sqlite)).toBe(expected);
    } finally { writer.close(); }
  });

  it.each(['checksum', 'ahead', 'unknown-table', 'unknown-view', 'unknown-trigger'])('refuses incompatible legacy %s without changing the owner or source bytes', async kind => {
    const { settings } = fixture(1);
    await seedOwner(settings);
    const connection = openDatabase(settings);
    if (kind === 'checksum') connection.sqlite.exec("UPDATE schema_migrations SET checksum='corrupt'");
    if (kind === 'ahead') connection.sqlite.pragma('user_version=99');
    if (kind === 'unknown-table') connection.sqlite.exec('CREATE TABLE unexpected_customer_data(id INTEGER)');
    if (kind === 'unknown-view') connection.sqlite.exec('CREATE VIEW unexpected_customer_view AS SELECT id FROM employee_accounts');
    if (kind === 'unknown-trigger') connection.sqlite.exec('CREATE TRIGGER unexpected_metadata_trigger AFTER UPDATE ON application_metadata BEGIN SELECT 1; END;');
    const staff = staffFingerprint(connection.sqlite); connection.close();
    const before = fileHash(settings.databasePath);
    expect(() => migrateApplicationDatabase(settings)).toThrowError(expect.objectContaining({ code: 'SCHEMA_INCOMPATIBLE' }));
    expect(fileHash(settings.databasePath)).toBe(before);
    const inspect = new Database(settings.databasePath, { readonly: true });
    expect(staffFingerprint(inspect)).toBe(staff); inspect.close();
    expect(fs.existsSync(path.join(settings.dataRoot, 'Backups'))).toBe(false);
  });
});

describe('native customer relational safeguards', () => {
  it('requires exactly one matching subtype at COMMIT, including NULL-pointer and wrong-kind cases', async () => {
    const { settings } = fixture(); const owner = await seedOwner(settings); const connection = openAccessDatabase(settings);
    try {
      const sqlite = connection.sqlite;
      const insertBase = (id: string, pointer: string | null) => sqlite.prepare("INSERT INTO customer_accounts(id,kind,display_number,status,version,private_customer_id,name_search,name_sort,created_at,updated_at,created_by,updated_by) VALUES(?,'B2C','K-000001','active',1,?,'test','test',1,1,?,?)").run(id, pointer, owner.id, owner.id);
      expect(() => sqlite.transaction(() => { insertBase(randomUUID(), null); }).immediate()).toThrow();
      const orphan = randomUUID();
      expect(() => sqlite.transaction(() => { insertBase(orphan, orphan); }).immediate()).toThrow();
      const wrong = randomUUID();
      expect(() => sqlite.transaction(() => { insertBase(wrong, wrong); sqlite.prepare("INSERT INTO organizations(account_id,name) VALUES(?,'TEST wrong kind')").run(wrong); }).immediate()).toThrow();
      expect(sqlite.prepare('SELECT COUNT(*) AS total FROM customer_accounts').get()).toEqual({ total: 0 });
      const valid = sqlite.transaction(() => createCustomer(sqlite, owner.id, 'B2C')).immediate();
      expect(valid.number).toBe('K-000001');
      expect(() => sqlite.prepare('UPDATE customer_accounts SET kind=? WHERE id=?').run('B2B', valid.id)).toThrow();
      expect(() => sqlite.prepare('UPDATE customer_accounts SET display_number=? WHERE id=?').run('K-999999', valid.id)).toThrow();
      expect(() => sqlite.prepare('UPDATE customer_accounts SET id=? WHERE id=?').run(randomUUID(), valid.id)).toThrow();
      expect(sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally { connection.close(); }
  });

  it('enforces same-organization parents, contact-unit ownership and immutable ownership', async () => {
    const { settings } = fixture(); const owner = await seedOwner(settings); const connection = openAccessDatabase(settings);
    try {
      const db = connection.sqlite;
      const [first, second] = db.transaction(() => [createCustomer(db, owner.id, 'B2B'), createCustomer(db, owner.id, 'B2B')]).immediate();
      const unitA = createUnit(db, first!.id, owner.id), unitB = createUnit(db, second!.id, owner.id);
      expect(() => createUnit(db, first!.id, owner.id, unitB)).toThrow();
      expect(() => createContact(db, first!.id, owner.id, unitB)).toThrow();
      const contact = createContact(db, first!.id, owner.id, unitA);
      expect(() => db.prepare('UPDATE organization_contacts SET organization_id=? WHERE id=?').run(second!.id, contact)).toThrow();
      expect(() => db.prepare('UPDATE organization_contacts SET unit_id=? WHERE id=?').run(unitB, contact)).toThrow();
      expect(() => db.prepare('UPDATE organization_units SET organization_id=? WHERE id=?').run(second!.id, unitA)).toThrow();
      expect(() => db.prepare('UPDATE organizations SET primary_contact_id=? WHERE account_id=?').run(contact, second!.id)).toThrow();
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally { connection.close(); }
  });

  it('rejects self-parent, deep cycles and competing reparent processes', async () => {
    const { settings } = fixture(); const owner = await seedOwner(settings); const connection = openAccessDatabase(settings);
    let first: string, second: string;
    try {
      const db = connection.sqlite, org = db.transaction(() => createCustomer(db, owner.id, 'B2B')).immediate();
      first = createUnit(db, org.id, owner.id); second = createUnit(db, org.id, owner.id);
      const leaf = createUnit(db, org.id, owner.id, first);
      expect(() => db.prepare('UPDATE organization_units SET parent_id=id WHERE id=?').run(first)).toThrow();
      expect(() => db.prepare('UPDATE organization_units SET parent_id=? WHERE id=?').run(leaf, first)).toThrow();
    } finally { connection.close(); }
    const results = await Promise.all([
      nativeProcess(settings, { operation: 'reparent', id: first!, parent: second! }),
      nativeProcess(settings, { operation: 'reparent', id: second!, parent: first! }),
    ]);
    expect(results.filter(result => result.ok)).toHaveLength(1);
    expect(results.filter(result => !result.ok)).toHaveLength(1);
    const inspect = openAccessDatabase(settings);
    expect(inspect.sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([]); inspect.close();
  });

  it('keeps one explicit active primary and never promotes a restored contact automatically', async () => {
    const { settings } = fixture(); const owner = await seedOwner(settings); const connection = openAccessDatabase(settings);
    try {
      const db = connection.sqlite, org = db.transaction(() => createCustomer(db, owner.id, 'B2B')).immediate();
      const unit = createUnit(db, org.id, owner.id), contact = createContact(db, org.id, owner.id, unit);
      db.prepare('UPDATE organizations SET primary_contact_id=? WHERE account_id=?').run(contact, org.id);
      db.prepare("UPDATE organization_units SET status='archived' WHERE id=?").run(unit);
      expect(db.prepare('SELECT primary_contact_id FROM organizations WHERE account_id=?').get(org.id)).toEqual({ primary_contact_id: contact });
      expect(() => db.prepare("UPDATE organization_contacts SET status='archived' WHERE id=?").run(contact)).toThrow();
      db.transaction(() => {
        db.prepare('UPDATE organizations SET primary_contact_id=NULL WHERE account_id=?').run(org.id);
        db.prepare("UPDATE organization_contacts SET status='archived' WHERE id=?").run(contact);
      }).immediate();
      expect(() => db.prepare('UPDATE organizations SET primary_contact_id=? WHERE account_id=?').run(contact, org.id)).toThrow();
      db.prepare("UPDATE organization_contacts SET status='active' WHERE id=?").run(contact);
      expect(db.prepare('SELECT primary_contact_id FROM organizations WHERE account_id=?').get(org.id)).toEqual({ primary_contact_id: null });
      db.prepare("UPDATE customer_accounts SET status='archived' WHERE id=?").run(org.id);
      db.prepare("UPDATE customer_accounts SET status='active' WHERE id=?").run(org.id);
      expect(db.prepare('SELECT status FROM organization_units WHERE id=?').get(unit)).toEqual({ status: 'archived' });
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally { connection.close(); }
  });

  it('allocates distinct permanent numbers across native processes and preserves counters on repeat migration', async () => {
    const { settings } = fixture(); const owner = await seedOwner(settings);
    const results = await Promise.all([
      nativeProcess(settings, { operation: 'create', kind: 'B2C', actor: owner.id }),
      nativeProcess(settings, { operation: 'create', kind: 'B2C', actor: owner.id }),
      nativeProcess(settings, { operation: 'create', kind: 'B2B', actor: owner.id }),
    ]);
    expect(results.every(result => result.ok)).toBe(true);
    expect(results.map(result => result.number).sort()).toEqual(['K-000001', 'K-000002', 'ORG-000001']);
    expect(migrateApplicationDatabase(settings)).toBe('existing');
    const connection = openAccessDatabase(settings);
    try {
      expect(connection.sqlite.prepare('SELECT kind,next_value FROM customer_sequences ORDER BY kind').all()).toEqual([{ kind: 'B2B', next_value: 2 }, { kind: 'B2C', next_value: 3 }]);
      connection.sqlite.prepare("UPDATE customer_sequences SET next_value=1000000 WHERE kind='B2C'").run();
      expect(connection.sqlite.transaction(() => createCustomer(connection.sqlite, owner.id, 'B2C')).immediate().number).toBe('K-1000000');
      expect(connection.sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally { connection.close(); }
  });

  it('requires all applied customer guards and both migration checksums before runtime access', () => {
    const { settings } = fixture(); const connection = openAccessDatabase(settings);
    expect(CURRENT_DATABASE_SCHEMA_VERSION).toBe(41);
    connection.sqlite.exec('DROP TRIGGER organization_units_cycle_update'); connection.close();
    const before = fileHash(settings.databasePath);
    expect(() => openAccessDatabase(settings)).toThrowError(expect.objectContaining({ code: 'SCHEMA_INCOMPATIBLE' }));
    expect(() => migrateApplicationDatabase(settings)).toThrow();
    expect(checkDatabaseHealth(settings)).toBe(false);
    expect(fileHash(settings.databasePath)).toBe(before);
  });
});
