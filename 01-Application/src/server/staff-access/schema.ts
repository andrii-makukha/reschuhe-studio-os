/** Pure versioned DDL, applied only by the explicit migration module. */
export const STAFF_ACCESS_SCHEMA_SQL = `
CREATE TABLE employee_accounts (
  id TEXT PRIMARY KEY NOT NULL,
  login TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  locale TEXT NOT NULL CHECK(locale IN ('de','ru')),
  active INTEGER NOT NULL CHECK(active IN (0,1)),
  version INTEGER NOT NULL CHECK(version >= 1),
  auth_version INTEGER NOT NULL CHECK(auth_version >= 1),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
CREATE TABLE password_credentials (
  employee_id TEXT PRIMARY KEY NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  password_hash TEXT NOT NULL,
  version INTEGER NOT NULL CHECK(version >= 1),
  must_change INTEGER NOT NULL CHECK(must_change IN (0,1)),
  changed_at INTEGER NOT NULL
) STRICT;
CREATE TABLE employee_roles (
  employee_id TEXT NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  role TEXT NOT NULL CHECK(role IN ('Admin','Management','Reception','ProcessingEmployee')),
  PRIMARY KEY(employee_id,role)
) STRICT;
CREATE TABLE employee_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  employee_id TEXT NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  dataset_id TEXT NOT NULL,
  runtime_instance_id TEXT NOT NULL,
  auth_version INTEGER NOT NULL,
  issued_at INTEGER NOT NULL,
  last_activity_at INTEGER NOT NULL,
  absolute_expires_at INTEGER NOT NULL,
  idle_expires_at INTEGER NOT NULL,
  reauthenticated_at INTEGER NOT NULL,
  revoked_at INTEGER
) STRICT;
CREATE INDEX employee_sessions_employee ON employee_sessions(employee_id,revoked_at);
CREATE INDEX employee_sessions_expiry ON employee_sessions(absolute_expires_at);
CREATE TABLE access_rate_buckets (
  id TEXT PRIMARY KEY NOT NULL,
  window_started_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL CHECK(attempts >= 0),
  updated_at INTEGER NOT NULL
) STRICT;
CREATE TABLE access_hash_leases (
  id TEXT PRIMARY KEY NOT NULL,
  runtime_instance_id TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX access_hash_leases_expiry ON access_hash_leases(expires_at);
CREATE TABLE access_security_events (
  id TEXT PRIMARY KEY NOT NULL,
  occurred_at INTEGER NOT NULL,
  event TEXT NOT NULL,
  actor_id TEXT REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  target_id TEXT REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL
) STRICT;
CREATE INDEX access_security_events_time ON access_security_events(occurred_at,id);
CREATE INDEX access_security_events_actor ON access_security_events(actor_id,occurred_at);
CREATE TABLE access_commands (
  actor_id TEXT NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  operation TEXT NOT NULL,
  command_id TEXT NOT NULL,
  payload_digest TEXT NOT NULL,
  secret_verifier TEXT,
  response_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(actor_id,operation,command_id)
) STRICT;
`;
