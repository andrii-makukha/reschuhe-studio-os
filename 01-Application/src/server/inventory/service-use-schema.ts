export const serviceUseSchema = `
UPDATE application_metadata SET schema_version=27 WHERE singleton=1;
CREATE TABLE stock_service_uses (
 movement_id TEXT PRIMARY KEY REFERENCES stock_movements(id),
 line_id TEXT NOT NULL REFERENCES commercial_lines(id),
 quality_version INTEGER NOT NULL CHECK(quality_version>=0)
) STRICT;
CREATE TRIGGER stock_service_uses_no_update BEFORE UPDATE ON stock_service_uses BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TRIGGER stock_service_uses_no_delete BEFORE DELETE ON stock_service_uses BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
`;
