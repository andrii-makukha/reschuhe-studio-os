export const dryingSchema = `
UPDATE application_metadata SET schema_version=24 WHERE singleton=1;
CREATE TABLE drying_places (
 id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, capacity INTEGER NOT NULL CHECK(capacity>0),
 created_by TEXT NOT NULL REFERENCES employee_accounts(id)
) STRICT;
CREATE TABLE drying_sessions (
 id TEXT PRIMARY KEY, place_id TEXT NOT NULL REFERENCES drying_places(id), root_id TEXT NOT NULL, part INTEGER NOT NULL,
 assignment_version INTEGER NOT NULL, version INTEGER NOT NULL CHECK(version>0 AND version%2=1),
 quantity INTEGER NOT NULL CHECK(quantity>0), started INTEGER NOT NULL, placed_by TEXT NOT NULL REFERENCES employee_accounts(id),
 ended INTEGER CHECK(ended>=started), removed_by TEXT REFERENCES employee_accounts(id), removal_id TEXT UNIQUE,
 CHECK ((ended IS NULL)=(removed_by IS NULL) AND (ended IS NULL)=(removal_id IS NULL)),
 FOREIGN KEY(root_id,part,assignment_version) REFERENCES processing_events(root_id,part,version),
 UNIQUE(root_id,part,version)
) STRICT;
CREATE UNIQUE INDEX drying_occupied_place ON drying_sessions(place_id) WHERE ended IS NULL;
CREATE UNIQUE INDEX drying_occupied_lot ON drying_sessions(root_id,part) WHERE ended IS NULL;
CREATE INDEX drying_previous_use ON drying_sessions(place_id,ended);
CREATE TRIGGER drying_close_once BEFORE UPDATE ON drying_sessions WHEN OLD.ended IS NOT NULL OR NEW.ended IS NULL
 OR NEW.id<>OLD.id OR NEW.place_id<>OLD.place_id OR NEW.root_id<>OLD.root_id OR NEW.part<>OLD.part
 OR NEW.assignment_version<>OLD.assignment_version OR NEW.version<>OLD.version OR NEW.quantity<>OLD.quantity
 OR NEW.started<>OLD.started OR NEW.placed_by<>OLD.placed_by BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TRIGGER drying_keep_session BEFORE DELETE ON drying_sessions BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
`;
