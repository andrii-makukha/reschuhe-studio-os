import 'server-only';

import { createHash } from 'node:crypto';
import { STAFF_ACCESS_SCHEMA_SQL } from '../staff-access/schema';

/** Frozen migration001. Preserve every SQL byte: already-applied checksums depend on it. */
export const STAFF_ACCESS_SCHEMA_VERSION = 1;
export const STAFF_ACCESS_ROOT_SCHEMA_SQL = `
CREATE TABLE application_metadata (
  singleton INTEGER PRIMARY KEY NOT NULL CHECK(singleton = 1),
  dataset_id TEXT NOT NULL,
  environment TEXT NOT NULL CHECK(environment IN ('development','test')),
  schema_version INTEGER NOT NULL CHECK(schema_version = 1),
  bootstrap_completed INTEGER NOT NULL DEFAULT 0 CHECK(bootstrap_completed IN (0,1)),
  created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE schema_migrations (
  version INTEGER PRIMARY KEY NOT NULL,
  checksum TEXT NOT NULL,
  applied_at INTEGER NOT NULL
) STRICT;
`;
export const STAFF_ACCESS_MIGRATION_SQL = STAFF_ACCESS_ROOT_SCHEMA_SQL + STAFF_ACCESS_SCHEMA_SQL;
export const STAFF_ACCESS_MIGRATION_CHECKSUM = createHash('sha256')
  .update(STAFF_ACCESS_ROOT_SCHEMA_SQL).update(STAFF_ACCESS_SCHEMA_SQL).digest('hex');
