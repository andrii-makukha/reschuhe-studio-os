export const overheadTables = ['overhead_policies', 'treatment_overhead_refs'] as const;

export const overheadSchema = `
UPDATE application_metadata SET schema_version=31 WHERE singleton=1;
CREATE TABLE overhead_policies (
  id TEXT PRIMARY KEY, version INTEGER NOT NULL UNIQUE CHECK(version>0),
  budget_cents INTEGER NOT NULL CHECK(budget_cents BETWEEN 0 AND 100000000),
  capacity_hundredths INTEGER NOT NULL CHECK(capacity_hundredths BETWEEN 1 AND 1000000),
  starts_at INTEGER NOT NULL, actor_id TEXT NOT NULL REFERENCES employee_accounts(id)
) STRICT;
CREATE TABLE treatment_overhead_refs (
  root_id TEXT NOT NULL, part INTEGER NOT NULL, line_id TEXT NOT NULL, version INTEGER NOT NULL,
  policy_id TEXT REFERENCES overhead_policies(id), PRIMARY KEY(root_id,part,line_id,version),
  FOREIGN KEY(root_id,part,line_id,version) REFERENCES treatment_events(root_id,part,line_id,version)
) STRICT;
CREATE TRIGGER capture_treatment_overhead AFTER INSERT ON treatment_events WHEN NEW.kind IN ('start','resume') BEGIN
  INSERT INTO treatment_overhead_refs VALUES(NEW.root_id,NEW.part,NEW.line_id,NEW.version,(
    SELECT id FROM overhead_policies WHERE starts_at<=NEW.occurred_at ORDER BY version DESC LIMIT 1));
END;
` + overheadTables.map(table => `
CREATE TRIGGER ${table}_no_update BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table} BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;`).join('');
