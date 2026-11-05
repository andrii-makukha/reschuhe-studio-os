import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { DataSettings } from '../../src/server/config/data-settings';
import { readAccessEnvironment } from '../../src/server/config/data-environment';
import { assertCompatibleApplicationSchema } from '../../src/server/database/application-migrations';
import { openDatabase } from '../../src/server/database/database-connection';
import { hashPassword } from '../../src/server/staff-access/password-hashing';

export const VERSION_TWO_TABLES = [
  'application_metadata', 'schema_migrations', 'employee_accounts', 'password_credentials', 'employee_roles',
  'employee_sessions', 'access_rate_buckets', 'access_hash_leases', 'access_security_events', 'access_commands',
  'customer_accounts', 'private_customers', 'organizations', 'organization_units', 'organization_contacts',
  'customer_sequences', 'customer_commands', 'customer_events',
] as const;
/** Native row snapshot, kept inside a synthetic test only and never logged. */
export function versionTwoSnapshot(sqlite: Database.Database) {
  return Object.fromEntries(VERSION_TWO_TABLES.map(table => [table,
    sqlite.prepare(`SELECT * FROM ${table}`).all().map(row => JSON.stringify(row)).sort(),
  ]));
}
export function snapshotDigest(snapshot: unknown): string {
  return createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
}
/** Populate every schema-two table in an explicitly isolated test dataset. */
async function seedPreviousStorage(settings: DataSettings, expectedVersion: 2 | 3) {
  const environment = readAccessEnvironment(settings);
  if (environment.environment !== 'test') throw new Error('TEST_DATASET_REQUIRED');
  const password = randomBytes(32).toString('base64url'), passwordHash = await hashPassword(password);
  const actorId = randomUUID(), sessionId = randomUUID(), runtimeId = randomUUID(), now = Date.now();
  const connection = openDatabase(settings), sqlite = connection.sqlite;
  try {
    if (assertCompatibleApplicationSchema(sqlite, environment) !== expectedVersion) throw new Error('EXPECTED_LEGACY_VERSION_REQUIRED');
    return sqlite.transaction(() => {
      sqlite.prepare("INSERT INTO employee_accounts(id,login,display_name,locale,active,version,auth_version,created_at,updated_at) VALUES(?,?,?,'ru',1,5,7,?,?)")
        .run(actorId, `test-${randomUUID().slice(0, 12)}`, 'TEST preserved owner', now - 1000, now);
      sqlite.prepare('INSERT INTO password_credentials(employee_id,password_hash,version,must_change,changed_at) VALUES(?,?,3,0,?)').run(actorId, passwordHash, now);
      for (const role of ['Admin', 'Management', 'Reception']) sqlite.prepare('INSERT INTO employee_roles(employee_id,role) VALUES(?,?)').run(actorId, role);
      sqlite.prepare('INSERT INTO employee_sessions(id,token_hash,employee_id,dataset_id,runtime_instance_id,auth_version,issued_at,last_activity_at,absolute_expires_at,idle_expires_at,reauthenticated_at,revoked_at) VALUES(?,?,?,?,?,7,?,?,?,?,?,NULL)')
        .run(sessionId, createHash('sha256').update(randomBytes(32)).digest('hex'), actorId, environment.datasetId, runtimeId, now, now, now + 28_800_000, now + 900_000, now);
      sqlite.prepare('INSERT INTO access_rate_buckets(id,window_started_at,attempts,updated_at) VALUES(?,?,3,?)').run('TEST preserved rate', now, now);
      sqlite.prepare('INSERT INTO access_hash_leases(id,runtime_instance_id,started_at,expires_at) VALUES(?,?,?,?)').run(randomUUID(), runtimeId, now, now + 30_000);
      sqlite.prepare('INSERT INTO access_security_events(id,occurred_at,event,actor_id,target_id,reason) VALUES(?,?,?,?,?,?)').run(randomUUID(), now, 'TESTPreserved', actorId, actorId, 'CONFIRMED');
      sqlite.prepare('INSERT INTO access_commands(actor_id,operation,command_id,payload_digest,secret_verifier,response_json,created_at) VALUES(?,?,?,?,NULL,?,?)').run(actorId, 'profile', randomUUID(), 'a'.repeat(64), 'null', now);
      sqlite.exec('UPDATE application_metadata SET bootstrap_completed=1 WHERE singleton=1');
      function customer(kind: 'B2C' | 'B2B', archived = false) {
        const id = randomUUID(), sequence = sqlite.prepare<[string], { value: number }>('UPDATE customer_sequences SET next_value=next_value+1 WHERE kind=? RETURNING next_value-1 AS value').get(kind)!;
        const number = `${kind === 'B2C' ? 'K' : 'ORG'}-${String(sequence.value).padStart(6, '0')}`;
        sqlite.prepare('INSERT INTO customer_accounts(id,kind,display_number,status,version,private_customer_id,organization_id,name_search,name_sort,phone_raw,phone_search,email_raw,email_search,address_city,created_at,updated_at,created_by,updated_by) VALUES(?,?,?,?,4,?,?,?,?,?,?,?,?,?,?,?,?,?)')
          .run(id, kind, number, archived ? 'archived' : 'active', kind === 'B2C' ? id : null, kind === 'B2B' ? id : null,
            'test synthetic', 'test synthetic', '+49 000 TEST', '49000', 'test@example.invalid', 'test@example.invalid', 'TEST city', now - 500, now, actorId, actorId);
        if (kind === 'B2C') sqlite.prepare("INSERT INTO private_customers(account_id,display_name,first_name,last_name) VALUES(?,'TEST private','TEST','private')").run(id);
        else sqlite.prepare("INSERT INTO organizations(account_id,name,legal_name,trading_name) VALUES(?,'TEST organization','TEST legal','TEST trading')").run(id);
        sqlite.prepare("INSERT INTO customer_events(id,account_id,event_type,entity_type,entity_id,actor_id,occurred_at,command_id,previous_version,version,account_version,changed_fields_json) VALUES(?,?,'created','account',?,?,?, ?,NULL,1,1,'[\"displayName\"]')")
          .run(randomUUID(), id, id, actorId, now - 500, randomUUID());
        if (archived) sqlite.prepare("INSERT INTO customer_events(id,account_id,event_type,entity_type,entity_id,actor_id,occurred_at,command_id,previous_version,version,account_version,changed_fields_json) VALUES(?,?,'archived','account',?,?,?,?,3,4,4,'[\"status\"]')")
          .run(randomUUID(), id, id, actorId, now, randomUUID());
        return id;
      }
      const customerId = customer('B2C'), archivedCustomerId = customer('B2C', true), organizationId = customer('B2B'), foreignOrganizationId = customer('B2B'), archivedOrganizationId = customer('B2B', true);
      const unitId = randomUUID(), archivedUnitId = randomUUID(), contactId = randomUUID(), archivedContactId = randomUUID();
      for (const [id, status, parent] of [[unitId, 'active', null], [archivedUnitId, 'archived', unitId]] as const) {
        sqlite.prepare("INSERT INTO organization_units(id,organization_id,parent_id,name,name_search,status,version,created_at,updated_at,created_by,updated_by) VALUES(?,?,?,'TEST unit','test unit',?,3,?,?,?,?)")
          .run(id, organizationId, parent, status, now - 500, now, actorId, actorId);
      }
      for (const [id, status] of [[contactId, 'active'], [archivedContactId, 'archived']] as const) {
        sqlite.prepare("INSERT INTO organization_contacts(id,organization_id,unit_id,display_name,name_search,status,version,created_at,updated_at,created_by,updated_by) VALUES(?,?,?,'TEST contact','test contact',?,2,?,?,?,?)")
          .run(id, organizationId, unitId, status, now - 500, now, actorId, actorId);
      }
      sqlite.prepare('UPDATE organizations SET primary_contact_id=? WHERE account_id=?').run(contactId, organizationId);
      sqlite.prepare("INSERT INTO customer_events(id,account_id,event_type,entity_type,entity_id,actor_id,occurred_at,command_id,previous_version,version,account_version,changed_fields_json) VALUES(?,?,'archived','contact',?,?,?,?,1,2,4,'[\"status\"]')")
        .run(randomUUID(), organizationId, archivedContactId, actorId, now, randomUUID());
      for (const expiresAt of [now - 1, now + 365 * 86_400_000]) sqlite.prepare('INSERT INTO customer_commands(actor_id,command_id,operation,payload_digest,result_json,completed_at,expires_at) VALUES(?,?,?,?,?,?,?)')
        .run(actorId, randomUUID(), 'update-account', 'b'.repeat(64), JSON.stringify({ accountId: customerId, version: 4 }), now - 1000, expiresAt);
      return { actorId, password, passwordHash, customerId, organizationId, foreignOrganizationId, archivedCustomerId, archivedOrganizationId, unitId, contactId, sessionId, runtimeId };
    }).immediate();
  } finally { connection.close(); }
}


export async function seedVersionTwoStorage(settings: DataSettings) {
  return seedPreviousStorage(settings, 2);
}

/** Shared populated staff/customer fixture with unchanged V2 semantics, inside frozen V3 only. */
export async function seedVersionThreeStaffAndCustomers(settings: DataSettings) {
  return seedPreviousStorage(settings, 3);
}
