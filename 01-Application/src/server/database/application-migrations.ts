import {feedbackSchema} from '../feedback/schema';
import {mailboxCheckSchema} from '../document-mail/check-schema';
import {rememberedSignInSchema} from '../staff-access/remembered-schema';
import {settingsSchema} from '../settings/schema';
import {shiftControlSchema} from '../shifts/control-schema';
import {pickupMailSchema} from '../document-mail/pickup-schema';
import {documentMailSchema} from '../document-mail/schema';
import {orderCardSchema} from '../order-card/schema';
import {invoiceArchiveSchema} from '../invoice-archive/schema';
import {receptionDocumentSchema} from '../reception-documents/schema';
import {overheadSchema} from '../costing/overhead-schema';
import {costSchema} from '../costing/schema';
import {equipmentSchema} from '../inventory/equipment-schema';
import {countSchema} from '../inventory/count-schema';
import {serviceUseSchema} from '../inventory/service-use-schema';
import {catalogSchema} from '../inventory/catalog-schema';
import {inventorySchema} from '../inventory/schema';
import 'server-only';
import { dryingSchema } from '../processing/drying-schema';
import { generalWorkSchema } from '../shifts/general-schema';
import { signingSchema } from '../signing/schema';
import { privacySchema } from '../passport/privacy-schema';
import { cameraDeviceSchema } from '../passport/camera-device-schema';
import { workReviewSchema } from '../processing/work-review-schema';

import { createHash } from 'node:crypto';
import Database from 'better-sqlite3';
import type { DataSettings } from '../config/data-settings';
import { AccessStorageError, assertEmptyAccessEnvironmentFiles, readAccessEnvironment, toAccessStorageError, type AccessEnvironment } from '../config/data-environment';
import { CUSTOMER_WORKSPACE_SCHEMA_SQL } from '../customer-workspace/schema';
import { SERVICES_PRICING_SCHEMA_SQL } from '../service-pricing/schema';
import { ORDER_WORKSPACE_SCHEMA_SQL } from '../order-workspace/schema';
import { assertDatabaseFile, DATABASE_BUSY_TIMEOUT_MS, openDatabase } from './database-connection';
import { STAFF_ACCESS_MIGRATION_CHECKSUM, STAFF_ACCESS_MIGRATION_SQL } from './migration-001-staff-access';

import { PROCESSING_SCHEMA_SQL } from '../processing/schema';

import { TREATMENT_SCHEMA_SQL } from '../processing/treatment-schema';

import { QUALITY_SCHEMA_SQL } from '../processing/quality-schema';
import { PICKUP_SCHEMA_SQL } from '../pickup/schema';
import { AFTERCARE_SCHEMA_SQL } from '../pickup/aftercare-schema';
import { SHIFT_SCHEMA_SQL } from '../shifts/schema';
import { CORRECTIONS_SCHEMA_SQL } from '../shifts/correction-schema';
import { AMENDMENT_SCHEMA_SQL } from '../shifts/amendment-schema';
import { TIMESHEET_SCHEMA_SQL } from '../shifts/timesheet-schema';
import { PHOTO_SCHEMA_SQL } from '../passport/schema';
import { HEIC_PHOTO_SCHEMA_SQL } from '../passport/heic-schema';
export const CURRENT_DATABASE_SCHEMA_VERSION = 41;
// V1's CHECK(schema_version=1) requires a controlled rebuild of this unreferenced singleton.
// Staff/customer rows are never copied, deleted, seeded or reset by this operation.
const METADATA_VERSION_TWO_SQL = `
CREATE TABLE application_metadata_next (
  singleton INTEGER PRIMARY KEY NOT NULL CHECK(singleton = 1),
  dataset_id TEXT NOT NULL,
  environment TEXT NOT NULL CHECK(environment IN ('development','test')),
  schema_version INTEGER NOT NULL CHECK(schema_version >= 1),
  bootstrap_completed INTEGER NOT NULL DEFAULT 0 CHECK(bootstrap_completed IN (0,1)),
  created_at INTEGER NOT NULL
) STRICT;
INSERT INTO application_metadata_next(singleton,dataset_id,environment,schema_version,bootstrap_completed,created_at)
  SELECT singleton,dataset_id,environment,2,bootstrap_completed,created_at FROM application_metadata;
`;
const METADATA_VERSION_TWO_SWAP_SQL = `
DROP TABLE application_metadata;
ALTER TABLE application_metadata_next RENAME TO application_metadata;
`;
export const CUSTOMER_MIGRATION_CHECKSUM = createHash('sha256')
  .update(METADATA_VERSION_TWO_SQL).update(METADATA_VERSION_TWO_SWAP_SQL).update(CUSTOMER_WORKSPACE_SCHEMA_SQL).digest('hex');
const METADATA_VERSION_THREE_SQL = '\nUPDATE application_metadata SET schema_version=3 WHERE singleton=1;\n';
export const ORDER_MIGRATION_CHECKSUM = createHash('sha256')
  .update(METADATA_VERSION_THREE_SQL).update(ORDER_WORKSPACE_SCHEMA_SQL).digest('hex');
const METADATA_VERSION_FOUR_SQL = '\nUPDATE application_metadata SET schema_version=4 WHERE singleton=1;\n';
export const SERVICES_PRICING_MIGRATION_CHECKSUM = createHash('sha256')
  .update(METADATA_VERSION_FOUR_SQL).update(SERVICES_PRICING_SCHEMA_SQL).digest('hex');
const versionFiveSql = '\nUPDATE application_metadata SET schema_version=5 WHERE singleton=1;\n' + PROCESSING_SCHEMA_SQL;
const versionSixSql = '\nUPDATE application_metadata SET schema_version=6 WHERE singleton=1;\n' + TREATMENT_SCHEMA_SQL;
const versionSevenSql = 'UPDATE application_metadata SET schema_version=7 WHERE singleton=1;' + QUALITY_SCHEMA_SQL;
const versionEightSql = 'UPDATE application_metadata SET schema_version=8 WHERE singleton=1;' + PICKUP_SCHEMA_SQL;
const versionNineSql = 'UPDATE application_metadata SET schema_version=9 WHERE singleton=1;' + AFTERCARE_SCHEMA_SQL;
const versionTenSql = 'UPDATE application_metadata SET schema_version=10 WHERE singleton=1;' + SHIFT_SCHEMA_SQL;
const versionElevenSql = 'UPDATE application_metadata SET schema_version=11 WHERE singleton=1;' + CORRECTIONS_SCHEMA_SQL;
const versionFourteenSql = 'UPDATE application_metadata SET schema_version=14 WHERE singleton=1;' + PHOTO_SCHEMA_SQL;
const versionThirteenSql = 'UPDATE application_metadata SET schema_version=13 WHERE singleton=1;' + TIMESHEET_SCHEMA_SQL;
const versionTwelveSql = 'UPDATE application_metadata SET schema_version=12 WHERE singleton=1;' + AMENDMENT_SCHEMA_SQL;
const versionFifteenSql = 'UPDATE application_metadata SET schema_version=15 WHERE singleton=1;' + HEIC_PHOTO_SCHEMA_SQL;
// Null means this visit has no recorded location. Never infer one from old notes.
const versionSixteenSql = `
UPDATE application_metadata SET schema_version=16 WHERE singleton=1;
ALTER TABLE order_items ADD COLUMN defect_zone TEXT
  CHECK (defect_zone IS NULL OR defect_zone IN ('toe','heel','sole','quarter','seam','lining'));
ALTER TABLE order_items ADD COLUMN defect_side TEXT
  CHECK ((defect_zone IS NULL) = (defect_side IS NULL) AND
    (defect_side IS NULL OR defect_side IN ('left','right','both')));
`;
const versionSeventeenSql = `
UPDATE application_metadata SET schema_version=17 WHERE singleton=1;
CREATE TABLE visit_defects (
  order_item_id TEXT NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK(position BETWEEN 1 AND 32),
  kind TEXT NOT NULL CHECK(kind IN ('soiling','scuff','scratch','crack','delamination','discoloration','priorRepair','openSeam')),
  zone TEXT NOT NULL CHECK(zone IN ('toe','heel','sole','quarter','seam','lining')),
  side TEXT NOT NULL CHECK(side IN ('left','right','both')),
  PRIMARY KEY(order_item_id,position)
) STRICT;
CREATE TRIGGER visit_defects_draft_insert BEFORE INSERT ON visit_defects
WHEN NOT EXISTS(SELECT 1 FROM order_items i JOIN orders o ON o.id=i.order_id WHERE i.id=NEW.order_item_id AND o.lifecycle='Draft')
BEGIN SELECT RAISE(ABORT,'IMMUTABLE_VISIT'); END;
CREATE TRIGGER visit_defects_no_update BEFORE UPDATE ON visit_defects
BEGIN SELECT RAISE(ABORT,'IMMUTABLE_VISIT'); END;
CREATE TRIGGER visit_defects_draft_delete BEFORE DELETE ON visit_defects
WHEN EXISTS(SELECT 1 FROM order_items i JOIN orders o ON o.id=i.order_id WHERE i.id=OLD.order_item_id AND o.lifecycle<>'Draft')
BEGIN SELECT RAISE(ABORT,'IMMUTABLE_VISIT'); END;
`;
const versionEighteenSql = `
UPDATE application_metadata SET schema_version=18 WHERE singleton=1;
CREATE TABLE express_norms (
 service_id TEXT NOT NULL REFERENCES service_catalog(id), unit TEXT NOT NULL CHECK(unit IN ('pair','piece')),
 minutes INTEGER NOT NULL CHECK(minutes BETWEEN 1 AND 1440), updated_by TEXT NOT NULL REFERENCES employee_accounts(id),
 PRIMARY KEY(service_id,unit)
) STRICT;
CREATE TABLE express_windows (
 id TEXT PRIMARY KEY NOT NULL, worker_id TEXT NOT NULL REFERENCES employee_accounts(id),
 starts INTEGER NOT NULL, ends INTEGER NOT NULL CHECK(ends>starts), closed INTEGER NOT NULL DEFAULT 0 CHECK(closed IN (0,1)),
 updated_by TEXT NOT NULL REFERENCES employee_accounts(id)
) STRICT;
CREATE INDEX express_windows_days ON express_windows(ends,worker_id);
CREATE TABLE express_bookings (
 window_id TEXT NOT NULL REFERENCES express_windows(id), item_id TEXT NOT NULL REFERENCES order_items(id),
 starts INTEGER NOT NULL, ends INTEGER NOT NULL CHECK(ends>starts), units INTEGER NOT NULL CHECK(units>0),
 promised_day TEXT NOT NULL, PRIMARY KEY(window_id,starts)
) STRICT;
CREATE INDEX express_bookings_item ON express_bookings(item_id);
`;
const migrations = [
  { version: 1, sql: STAFF_ACCESS_MIGRATION_SQL, checksum: STAFF_ACCESS_MIGRATION_CHECKSUM },
  { version: 2, sql: METADATA_VERSION_TWO_SQL + METADATA_VERSION_TWO_SWAP_SQL + CUSTOMER_WORKSPACE_SCHEMA_SQL, checksum: CUSTOMER_MIGRATION_CHECKSUM },
  { version: 3, sql: METADATA_VERSION_THREE_SQL + ORDER_WORKSPACE_SCHEMA_SQL, checksum: ORDER_MIGRATION_CHECKSUM },
  { version: 4, sql: METADATA_VERSION_FOUR_SQL + SERVICES_PRICING_SCHEMA_SQL, checksum: SERVICES_PRICING_MIGRATION_CHECKSUM },
  { version: 5, sql: versionFiveSql, checksum: createHash('sha256').update(versionFiveSql).digest('hex') },
  { version: 6, sql: versionSixSql, checksum: createHash('sha256').update(versionSixSql).digest('hex') },
  { version: 7, sql: versionSevenSql, checksum: createHash('sha256').update(versionSevenSql).digest('hex') },
  { version: 8, sql: versionEightSql, checksum: createHash('sha256').update(versionEightSql).digest('hex') },
  { version: 9, sql: versionNineSql, checksum: createHash('sha256').update(versionNineSql).digest('hex') },
  { version: 10, sql: versionTenSql, checksum: createHash('sha256').update(versionTenSql).digest('hex') },
  { version: 11, sql: versionElevenSql, checksum: createHash('sha256').update(versionElevenSql).digest('hex') },
  { version: 12, sql: versionTwelveSql, checksum: createHash('sha256').update(versionTwelveSql).digest('hex') },
  { version: 13, sql: versionThirteenSql, checksum: createHash('sha256').update(versionThirteenSql).digest('hex') },
  { version: 14, sql: versionFourteenSql, checksum: createHash('sha256').update(versionFourteenSql).digest('hex') },
  { version: 15, sql: versionFifteenSql, checksum: createHash('sha256').update(versionFifteenSql).digest('hex') },
  { version: 16, sql: versionSixteenSql, checksum: createHash('sha256').update(versionSixteenSql).digest('hex') },
  { version: 17, sql: versionSeventeenSql, checksum: createHash('sha256').update(versionSeventeenSql).digest('hex') },
  { version: 18, sql: versionEighteenSql, checksum: createHash('sha256').update(versionEighteenSql).digest('hex') },
  { version: 19, sql: workReviewSchema, checksum: createHash('sha256').update(workReviewSchema).digest('hex') },
  { version: 20, sql: cameraDeviceSchema, checksum: createHash('sha256').update(cameraDeviceSchema).digest('hex') },
  { version: 21, sql: privacySchema, checksum: createHash('sha256').update(privacySchema).digest('hex') },
  { version: 22, sql: signingSchema, checksum: createHash('sha256').update(signingSchema).digest('hex') },
  { version: 23, sql: generalWorkSchema, checksum: createHash('sha256').update(generalWorkSchema).digest('hex') },
  { version: 24, sql: dryingSchema, checksum: createHash('sha256').update(dryingSchema).digest('hex') },
  { version: 25, sql: inventorySchema, checksum: createHash('sha256').update(inventorySchema).digest('hex') },
  {version:26,sql:catalogSchema,checksum:createHash('sha256').update(catalogSchema).digest('hex')},
  {version:27,sql:serviceUseSchema,checksum:createHash('sha256').update(serviceUseSchema).digest('hex')},
  {version:28,sql:countSchema,checksum:createHash('sha256').update(countSchema).digest('hex')},
  {version:29,sql:equipmentSchema,checksum:createHash('sha256').update(equipmentSchema).digest('hex')},
  {version:30,sql:costSchema,checksum:createHash('sha256').update(costSchema).digest('hex')},
  {version:31,sql:overheadSchema,checksum:createHash('sha256').update(overheadSchema).digest('hex')},
  {version:32,sql:receptionDocumentSchema,checksum:createHash('sha256').update(receptionDocumentSchema).digest('hex')},
  {version:33,sql:invoiceArchiveSchema,checksum:createHash('sha256').update(invoiceArchiveSchema).digest('hex')},
  {version:34,sql:orderCardSchema,checksum:createHash('sha256').update(orderCardSchema).digest('hex')},
  {version:35,sql:documentMailSchema,checksum:createHash('sha256').update(documentMailSchema).digest('hex')},
  {version:36,sql:pickupMailSchema,checksum:createHash('sha256').update(pickupMailSchema).digest('hex')},
  {version:37,sql:mailboxCheckSchema,checksum:createHash('sha256').update(mailboxCheckSchema).digest('hex')},
  {version:38,sql:feedbackSchema,checksum:createHash('sha256').update(feedbackSchema).digest('hex')},
  {version:39,sql:rememberedSignInSchema,checksum:createHash('sha256').update(rememberedSignInSchema).digest('hex')},
  {version:40,sql:settingsSchema,checksum:createHash('sha256').update(settingsSchema).digest('hex')},
  {version:41,sql:shiftControlSchema,checksum:createHash('sha256').update(shiftControlSchema).digest('hex')},
] as const;
interface MetadataRow {
  singleton: number;
  dataset_id: string;
  environment: string;
  schema_version: number;
  bootstrap_completed: number;
  created_at: number;
}
interface MigrationRow { version: number; checksum: string }
const objectsFor = (version: number) => {
  // V4 deliberately recreates order objects under their original names. Transient copy tables never survive COMMIT.
  const objects = migrations.filter(item => item.version <= version).flatMap(item =>
    [...item.sql.matchAll(/CREATE\s+(?:(UNIQUE)\s+)?(TABLE|INDEX|TRIGGER|VIEW)\s+(\w+)/g)]
      .filter(match => !['stock_movements_next','drying_places_next','application_metadata_next', 'orders_next', 'visit_photos_next'].includes(match[3]!))
      .map(match => ({ type: match[2]!.toLowerCase(), name: match[3]! })),
  );
  return [...new Map(objects.map(item => [`${item.type}:${item.name}`, item])).values()];
};
function incompatible(): never { throw new AccessStorageError('SCHEMA_INCOMPATIBLE'); }
function versionOf(sqlite: Database.Database): number {
  const version = sqlite.pragma('user_version', { simple: true });
  if (typeof version !== 'number' || !Number.isSafeInteger(version)) return incompatible();
  return version;
}
function metadataOf(sqlite: Database.Database): MetadataRow {
  const rows = sqlite.prepare<[], MetadataRow>('SELECT singleton,dataset_id,environment,schema_version,bootstrap_completed,created_at FROM application_metadata').all();
  if (rows.length !== 1 || !rows[0]) return incompatible();
  return rows[0];
}
function assertEmptyVersionZero(sqlite: Database.Database): void {
  if (versionOf(sqlite) !== 0
    || sqlite.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().length !== 0
    || sqlite.pragma('quick_check(1)', { simple: true }) !== 'ok') incompatible();
}

/** Read-only compatibility for explicit legacy upgrade/backup; normal runtime additionally requires latest. */
export function assertCompatibleApplicationSchema(sqlite: Database.Database, environment: AccessEnvironment): number {
  try {
    const version = versionOf(sqlite);
    if (version < 1 || version > CURRENT_DATABASE_SCHEMA_VERSION) incompatible();
    const metadata = metadataOf(sqlite);
    if (metadata.singleton !== 1 || metadata.dataset_id !== environment.datasetId
      || metadata.environment !== environment.environment || metadata.schema_version !== version
      || (metadata.bootstrap_completed !== 0 && metadata.bootstrap_completed !== 1)) incompatible();
    const applied = sqlite.prepare<[], MigrationRow>('SELECT version,checksum FROM schema_migrations ORDER BY version').all();
    if (applied.length !== version || applied.some((item, index) => item.version !== index + 1
      || item.checksum !== migrations[index]?.checksum)) incompatible();
    // Comparing the complete sets detects both missing and unexpected objects in a single catalogue read.
    const allowedObjects = objectsFor(version).map(item => `${item.type}:${item.name}`).sort();
    const actualObjects = sqlite.prepare<[], { type: string; name: string }>("SELECT type,name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND type IN ('table','index','trigger','view')").all()
      .map(item => `${item.type}:${item.name}`).sort();
    if (JSON.stringify(actualObjects) !== JSON.stringify(allowedObjects)) incompatible();
    return version;
  } catch (error) {
    if (error instanceof AccessStorageError) throw error;
    return incompatible();
  }
}
export function assertCurrentApplicationSchema(sqlite: Database.Database, environment: AccessEnvironment): void {
  if (assertCompatibleApplicationSchema(sqlite, environment) !== CURRENT_DATABASE_SCHEMA_VERSION) incompatible();
}
function assertUpgradeSource(sqlite: Database.Database, environment: AccessEnvironment): number {
  const version = versionOf(sqlite);
  if (version === 0) assertEmptyVersionZero(sqlite);
  else assertCompatibleApplicationSchema(sqlite, environment);
  if (sqlite.pragma('quick_check(1)', { simple: true }) !== 'ok'
    || sqlite.prepare('PRAGMA foreign_key_check').all().length !== 0) incompatible();
  return version;
}
function assertMetadataPreserved(before: MetadataRow, after: MetadataRow, target: number): void {
  if (before.singleton !== after.singleton || before.dataset_id !== after.dataset_id
    || before.environment !== after.environment || before.bootstrap_completed !== after.bootstrap_completed
    || before.created_at !== after.created_at || after.schema_version !== target) incompatible();
}
function migrateTo(settings: DataSettings, target: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20 | 21 | 22 | 23 | 24 | 25 | 26 | 27 | 28 | 29 | 30 | 31 | 32 | 33 | 34 | 35 | 36 | 37 | 38 | 39 | 40 | 41, legacyTestOnly = false): 'created' | 'existing' {
  let preflight: Database.Database | undefined;
  let connection: ReturnType<typeof openDatabase> | undefined;
  try {
    const environment = readAccessEnvironment(settings);
    if (legacyTestOnly && environment.environment !== 'test') incompatible();
    assertDatabaseFile(settings);
    preflight = new Database(settings.databasePath, { readonly: true, fileMustExist: true, timeout: DATABASE_BUSY_TIMEOUT_MS });
    preflight.pragma('query_only = ON');
    preflight.pragma('foreign_keys = ON');
    preflight.pragma('trusted_schema = OFF');
    const reader = preflight;
    const initialVersion = reader.transaction(() => assertUpgradeSource(reader, environment)).deferred();
    if (initialVersion > target || (legacyTestOnly && initialVersion !== 0)) incompatible();
    if (initialVersion === target) return 'existing';
    if (initialVersion === 0) assertEmptyAccessEnvironmentFiles(settings, environment.environment);
    preflight.close(); preflight = undefined;
    connection = openDatabase(settings);
    const sqlite = connection.sqlite;
    if ((initialVersion < 4 && target >= 4) || (initialVersion < 15 && target >= 15) || (initialVersion < 26 && target >= 26) || (initialVersion < 28 && target >= 28)) {
      // SQLite's documented generalized ALTER TABLE procedure requires this outside BEGIN.
      // This dedicated connection is never returned to runtime callers; every step and FK check stays in one transaction.
      sqlite.pragma('foreign_keys = OFF');
      if (sqlite.pragma('foreign_keys', { simple: true }) !== 0) incompatible();
    }
    return sqlite.transaction((): 'created' | 'existing' => {
      let version = assertUpgradeSource(sqlite, environment);
      if (version > target || (legacyTestOnly && version !== 0)) incompatible();
      if (version === target) return 'existing';
      for (const migration of migrations) {
        if (migration.version <= version || migration.version > target) continue;
        const before = migration.version >= 2 ? metadataOf(sqlite) : undefined;
        if (migration.version === 2) {
          // No applied V1 FK references this singleton. Refuse an unexpected dependency before DROP.
          const tables = sqlite.prepare<[], { name: string }>("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
          for (const table of tables) {
            const quoted = `"${table.name.replaceAll('"', '""')}"`;
            if (sqlite.prepare<[], { table: string }>(`PRAGMA foreign_key_list(${quoted})`).all().some(item => item.table === 'application_metadata')) incompatible();
          }
        }
        if (migration.version === 2 && before) {
          sqlite.exec(METADATA_VERSION_TWO_SQL);
          const copied = sqlite.prepare<[], MetadataRow>('SELECT singleton,dataset_id,environment,schema_version,bootstrap_completed,created_at FROM application_metadata_next').all();
          if (copied.length !== 1 || !copied[0]) incompatible();
          assertMetadataPreserved(before, copied[0], 2);
          sqlite.exec(METADATA_VERSION_TWO_SWAP_SQL);
          assertMetadataPreserved(before, metadataOf(sqlite), migration.version);
          sqlite.exec(CUSTOMER_WORKSPACE_SCHEMA_SQL);
        } else sqlite.exec(migration.sql);
        const now = Date.now();
        if (migration.version === 1) {
          sqlite.prepare('INSERT INTO application_metadata(singleton,dataset_id,environment,schema_version,bootstrap_completed,created_at) VALUES(1,?,?,1,0,?)')
            .run(environment.datasetId, environment.environment, now);
        } else if (before) assertMetadataPreserved(before, metadataOf(sqlite), migration.version);
        sqlite.prepare('INSERT INTO schema_migrations(version,checksum,applied_at) VALUES(?,?,?)').run(migration.version, migration.checksum, now);
        sqlite.pragma(`user_version = ${migration.version}`);
        version = assertCompatibleApplicationSchema(sqlite, environment);
        if (sqlite.prepare('PRAGMA foreign_key_check').all().length !== 0) incompatible();
      }
      if (version !== target) incompatible();
      return 'created';
    }).immediate();
  } catch (error) { throw toAccessStorageError(error); }
  finally {
    preflight?.close();
    if (connection) {
      try {
        connection.sqlite.pragma('foreign_keys = ON');
        if (connection.sqlite.pragma('foreign_keys', { simple: true }) !== 1) incompatible();
      } finally { connection.close(); }
    }
  }
}

/** Explicit latest migration only; never invoked by import, rendering, health or ordinary connection. */
export function migrateApplicationDatabase(settings: DataSettings): 'created' | 'existing' {
  return migrateTo(settings, CURRENT_DATABASE_SCHEMA_VERSION);
}
/** Synthetic fixture support only: cannot open development, reapply V1, or downgrade a populated schema. */
export function migrateApplicationDatabaseToVersionOneForTests(settings: DataSettings): 'created' {
  const result = migrateTo(settings, 1, true);
  if (result !== 'created') incompatible();
  return result;
}

/** Phase-zero test fixture only: cannot open development, reapply V2, or downgrade any schema. */
export function migrateApplicationDatabaseToVersionTwoForTests(settings: DataSettings): 'created' {
  const result = migrateTo(settings, 2, true);
  if (result !== 'created') incompatible();
  return result;
}


/** Phase-zero test fixture only: cannot open development, reapply V3, or downgrade any schema. */
export function migrateApplicationDatabaseToVersionThreeForTests(settings: DataSettings): 'created' {
  const result = migrateTo(settings, 3, true);
  if (result !== 'created') incompatible();
  return result;
}

/** Explicit target for the older Stage 06 maintenance command. */
export function migrateToPricingVersion(settings: DataSettings) { return migrateTo(settings, 4); }

export function migrateToIntakeVersion(settings: DataSettings) { return migrateTo(settings, 3); }
export function migrateToCustomerVersion(settings: DataSettings) { return migrateTo(settings, 2); }

export function migrateToResponsibilityVersion(settings: DataSettings) { return migrateTo(settings, 5); }
export function migrateToTreatmentVersion(settings: DataSettings) { return migrateTo(settings, 6); }
export function migrateToQualityVersion(settings: DataSettings) { return migrateTo(settings, 7); }
export function migrateToPickupVersion(settings: DataSettings) { return migrateTo(settings, 8); }
export function migrateToAftercareVersion(settings: DataSettings) { return migrateTo(settings, 9); }
export function migrateToShiftsVersion(settings: DataSettings) { return migrateTo(settings, 10); }
export function migrateToCorrectionVersion(settings: DataSettings) { return migrateTo(settings, 11); }
export function migrateToTimesheetVersion(settings: DataSettings) { return migrateTo(settings, 13); }
export function migrateToAmendmentVersion(settings: DataSettings) { return migrateTo(settings, 12); }

export function migrateToGeneralWorkVersion(settings: DataSettings) { return migrateTo(settings, 23); }
export function migrateToSigningVersion(settings: DataSettings) { return migrateTo(settings, 22); }
export function migrateToPrivacyVersion(settings: DataSettings) { return migrateTo(settings, 21); }
export function migrateToCameraVersion(settings: DataSettings) { return migrateTo(settings, 20); }
export function migrateToWorkReviewVersion(settings: DataSettings) { return migrateTo(settings, 19); }
export function migrateToCapacityVersion(settings: DataSettings) { return migrateTo(settings, 18); }
export function migrateToDefectListsVersion(settings: DataSettings) { return migrateTo(settings, 17); }
export function migrateToSingleInspectionVersion(settings: DataSettings) { return migrateTo(settings, 16); }
export function migrateToHeicVersion(settings: DataSettings) { return migrateTo(settings, 15); }
export function migrateToPassportVersion(settings: DataSettings) { return migrateTo(settings, 14); }

export function migrateToDryingVersion(settings:DataSettings) {return migrateTo(settings,24);}

export function migrateToSettingsVersion(settings:DataSettings) { return migrateTo(settings,40); }
export function migrateToRememberedSignIn(settings:DataSettings) { return migrateTo(settings,39); }
export function migrateToCustomerFeedback(settings:DataSettings) { return migrateTo(settings,38); }
export function migrateToMailboxChecks(settings:DataSettings) { return migrateTo(settings,37); }
export function migrateToPickupMail(settings:DataSettings) { return migrateTo(settings,36); }
export function migrateToDocumentMail(settings:DataSettings) {return migrateTo(settings,35);}
export function migrateToOrderCards(settings: DataSettings) { return migrateTo(settings, 34); }
export function migrateToInvoiceArchive(settings: DataSettings) { return migrateTo(settings, 33); }
export function migrateToReceptionDocuments(settings: DataSettings) { return migrateTo(settings, 32); }
export function migrateToOverheadVersion(settings: DataSettings) { return migrateTo(settings, 31); }
export function migrateToDirectCostVersion(settings: DataSettings) { return migrateTo(settings, 30); }
export function migrateToEquipmentVersion(settings:DataSettings){return migrateTo(settings,29);}
export function migrateToStockCountVersion(settings:DataSettings){return migrateTo(settings,28);}
export function migrateToServiceUseVersion(settings:DataSettings){return migrateTo(settings,27);}
export function migrateToCatalogVersion(settings:DataSettings){return migrateTo(settings,26);}
export function migrateToStockVersion(settings:DataSettings){return migrateTo(settings,25);}
