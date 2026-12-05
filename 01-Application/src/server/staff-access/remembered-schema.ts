// Schema 39: remembered sign-in on this Mac for Admin and Management (owner decision 05.12.2026).
// Only SHA-256 digests of the device tokens are stored. auth_version ties a remembered sign-in to the
// employee's current password, roles and activity; previous_token_hash detects reuse after rotation.
export const rememberedSignInSchema = `
UPDATE application_metadata SET schema_version=39 WHERE singleton=1;
CREATE TABLE remembered_devices (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36),
  employee_id TEXT NOT NULL REFERENCES employee_accounts(id),
  dataset_id TEXT NOT NULL CHECK(length(dataset_id)=36),
  token_hash TEXT NOT NULL UNIQUE CHECK(length(token_hash)=64),
  previous_token_hash TEXT CHECK(previous_token_hash IS NULL OR length(previous_token_hash)=64),
  auth_version INTEGER NOT NULL CHECK(auth_version>=1),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK(expires_at>created_at),
  last_used_at INTEGER NOT NULL,
  revoked_at INTEGER
) STRICT;
CREATE INDEX remembered_devices_employee ON remembered_devices(employee_id,revoked_at);
CREATE INDEX remembered_devices_previous ON remembered_devices(previous_token_hash);
`;
