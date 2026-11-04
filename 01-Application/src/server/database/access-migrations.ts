import 'server-only';

// Backward-compatible names; one canonical application migration chain owns all schema changes.
export { STAFF_ACCESS_SCHEMA_VERSION, STAFF_ACCESS_MIGRATION_CHECKSUM } from './migration-001-staff-access';
export { assertCurrentApplicationSchema as assertCompatibleAccessSchema, migrateApplicationDatabase as migrateStaffAccess } from './application-migrations';
