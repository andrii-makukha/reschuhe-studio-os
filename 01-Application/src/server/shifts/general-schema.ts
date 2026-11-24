export const generalWorkSchema = `
UPDATE application_metadata SET schema_version=23 WHERE singleton=1;
CREATE TABLE general_work_events (
  employee_id TEXT NOT NULL REFERENCES employee_accounts(id),
  version INTEGER NOT NULL CHECK(version>0),
  shift_version INTEGER NOT NULL,
  category TEXT CHECK(category IN ('reception','cleaning','preparation','other')),
  at INTEGER NOT NULL CHECK(at>=0),
  command_id TEXT NOT NULL,
  PRIMARY KEY(employee_id,version),
  UNIQUE(employee_id,command_id),
  FOREIGN KEY(employee_id,shift_version) REFERENCES shift_events(employee_id,version)
) STRICT;
CREATE INDEX general_work_time ON general_work_events(employee_id,at);
CREATE VIEW general_work_intervals AS
  SELECT s.employee_id,s.category,s.at AS start,n.at AS end FROM general_work_events s
  LEFT JOIN general_work_events n ON n.employee_id=s.employee_id AND n.version=s.version+1
  WHERE s.category IS NOT NULL;
CREATE TRIGGER finish_general_with_shift AFTER INSERT ON shift_events WHEN NEW.kind IN ('break','end') BEGIN
  INSERT INTO general_work_events(employee_id,version,shift_version,category,at,command_id)
    SELECT employee_id, version+1, NEW.version, NULL, NEW.occurred_at, 'shift-' || NEW.command_id FROM general_work_events
    WHERE employee_id=NEW.employee_id AND version=(SELECT max(version) FROM general_work_events WHERE employee_id=NEW.employee_id)
      AND category IS NOT NULL;
END;
CREATE TRIGGER general_event_sequence BEFORE INSERT ON general_work_events BEGIN
  SELECT RAISE(ABORT,'CONFLICT') WHERE NEW.version<>1+coalesce((SELECT max(version) FROM general_work_events WHERE employee_id=NEW.employee_id),0)
    OR NEW.at<coalesce((SELECT at FROM general_work_events WHERE employee_id=NEW.employee_id AND version=NEW.version-1),0);
END;
CREATE TRIGGER general_work_fixed_update BEFORE UPDATE ON general_work_events BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TRIGGER general_work_fixed_delete BEFORE DELETE ON general_work_events BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
`;
