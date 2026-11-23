export const privacyTables = ['photo_requests', 'photo_request_items', 'photo_request_decisions'] as const;
export const privacySchema = `
UPDATE application_metadata SET schema_version=21 WHERE singleton=1;
CREATE TABLE photo_requests (
 id TEXT PRIMARY KEY NOT NULL, visit_id TEXT NOT NULL REFERENCES work_lots(id),
 actor_id TEXT NOT NULL REFERENCES employee_accounts(id), created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX photo_request_visit ON photo_requests(visit_id,created_at);
CREATE TABLE photo_request_items (
 request_id TEXT NOT NULL REFERENCES photo_requests(id), photo_id TEXT NOT NULL REFERENCES visit_photos(id),
 PRIMARY KEY(request_id,photo_id)
) STRICT;
CREATE TRIGGER photo_request_scope BEFORE INSERT ON photo_request_items
WHEN NOT EXISTS(SELECT 1 FROM photo_requests r JOIN visit_photos p ON p.visit_id=r.visit_id
 WHERE r.id=NEW.request_id AND p.id=NEW.photo_id)
BEGIN SELECT RAISE(ABORT,'WRONG_VISIT'); END;
CREATE TABLE photo_request_decisions (
 id TEXT PRIMARY KEY NOT NULL, request_id TEXT NOT NULL REFERENCES photo_requests(id),
 version INTEGER NOT NULL CHECK(version>0), action TEXT NOT NULL CHECK(action IN ('defer','approve','retain')),
 actor_id TEXT NOT NULL REFERENCES employee_accounts(id), reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),
 created_at INTEGER NOT NULL, UNIQUE(request_id,version)
) STRICT;
${privacyTables.map(table => `
CREATE TRIGGER ${table}_no_update BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table} BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
`).join('')}`;
