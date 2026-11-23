export const cameraDeviceSchema = `
UPDATE application_metadata SET schema_version=20 WHERE singleton=1;
CREATE TABLE camera_devices (
 fingerprint TEXT PRIMARY KEY NOT NULL CHECK(length(fingerprint)=95),
 employee_id TEXT NOT NULL REFERENCES employee_accounts(id),
 label TEXT NOT NULL CHECK(length(trim(label)) BETWEEN 1 AND 60),
 created_by TEXT NOT NULL REFERENCES employee_accounts(id),
 created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL CHECK(expires_at>created_at),
 revoked_by TEXT REFERENCES employee_accounts(id), revoked_at INTEGER,
 CHECK((revoked_by IS NULL)=(revoked_at IS NULL))
) STRICT;
CREATE TRIGGER camera_devices_revoke_only BEFORE UPDATE ON camera_devices
WHEN OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL OR NEW.fingerprint!=OLD.fingerprint
 OR NEW.employee_id!=OLD.employee_id OR NEW.label!=OLD.label OR NEW.created_by!=OLD.created_by
 OR NEW.created_at!=OLD.created_at OR NEW.expires_at!=OLD.expires_at
BEGIN SELECT RAISE(ABORT,'IMMUTABLE_DEVICE'); END;
CREATE TRIGGER camera_devices_no_delete BEFORE DELETE ON camera_devices
BEGIN SELECT RAISE(ABORT,'IMMUTABLE_DEVICE'); END;
`;
