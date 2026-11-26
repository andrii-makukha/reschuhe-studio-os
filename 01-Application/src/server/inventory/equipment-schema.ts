export const equipmentSchema = `
UPDATE application_metadata SET schema_version=29 WHERE singleton=1;
CREATE TABLE equipment_items (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('dryer','machine','brush','tool','textile')),
  name TEXT COLLATE NOCASE,
  drying_place_id TEXT UNIQUE REFERENCES drying_places(id),
  replace_on TEXT,
  created_by TEXT REFERENCES employee_accounts(id),
  CHECK((kind='dryer' AND drying_place_id IS NOT NULL AND drying_place_id=id AND name IS NULL AND replace_on IS NULL)
     OR (kind<>'dryer' AND drying_place_id IS NULL AND name IS NOT NULL AND length(trim(name)) BETWEEN 1 AND 80 AND created_by IS NOT NULL)),
  UNIQUE(kind,name)
) STRICT;
INSERT INTO equipment_items(id,kind,drying_place_id,created_by) SELECT id,'dryer',id,created_by FROM drying_places;
CREATE TRIGGER register_drying_equipment AFTER INSERT ON drying_places BEGIN
  INSERT INTO equipment_items(id,kind,drying_place_id,created_by) VALUES(NEW.id,'dryer',NEW.id,NEW.created_by);
END;
CREATE TABLE equipment_events (
  item_id TEXT NOT NULL REFERENCES equipment_items(id),
  version INTEGER NOT NULL CHECK(version>0),
  kind TEXT NOT NULL CHECK(kind IN ('fault','repair')),
  command_id TEXT NOT NULL UNIQUE,
  at INTEGER NOT NULL CHECK(at>=0),
  actor TEXT NOT NULL REFERENCES employee_accounts(id),
  responsible TEXT REFERENCES employee_accounts(id),
  note TEXT NOT NULL CHECK(length(trim(note)) BETWEEN 1 AND 400),
  PRIMARY KEY(item_id,version),
  CHECK((kind='fault' AND version%2=1 AND responsible IS NOT NULL)
     OR (kind='repair' AND version%2=0 AND responsible IS NULL))
) STRICT;
CREATE TRIGGER equipment_event_sequence BEFORE INSERT ON equipment_events WHEN
  NEW.version<>(SELECT COALESCE(MAX(version),0)+1 FROM equipment_events WHERE item_id=NEW.item_id)
  OR NEW.at<COALESCE((SELECT at FROM equipment_events WHERE item_id=NEW.item_id ORDER BY version DESC LIMIT 1),0)
  BEGIN SELECT RAISE(ABORT,'INVALID_SEQUENCE'); END;
CREATE TRIGGER equipment_events_no_update BEFORE UPDATE ON equipment_events BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TRIGGER equipment_events_no_delete BEFORE DELETE ON equipment_events BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
`;
