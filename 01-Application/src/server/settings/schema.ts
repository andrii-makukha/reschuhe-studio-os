// Schema 40 (S11 / F73, owner approval 10.12.2026): studio settings by level and personal preferences.
// Both tables only grow: a change is a new version row, never an update (triggers below). value_json NULL means
// "back to the default". studio_id follows ADR-multi-studio (every new table, 'main' for this studio); the CHECKs
// test the whole string, not only its first character (owner remark 10.12.2026).
export const settingsTables = ['employee_preferences', 'setting_values'] as const;
export const settingsSchema = `
UPDATE application_metadata SET schema_version=40 WHERE singleton=1;
CREATE TABLE setting_values (
  studio_id TEXT NOT NULL DEFAULT 'main' CHECK(studio_id NOT GLOB '*[^a-z0-9]*' AND length(studio_id) BETWEEN 1 AND 32),
  scope TEXT NOT NULL CHECK(scope IN ('network','studio')),
  key TEXT NOT NULL CHECK(key NOT GLOB '*[^a-z0-9._-]*' AND key GLOB '[a-z]*' AND length(key) BETWEEN 3 AND 80),
  version INTEGER NOT NULL CHECK(version>0),
  value_json TEXT CHECK(value_json IS NULL OR json_valid(value_json)),
  actor_id TEXT NOT NULL REFERENCES employee_accounts(id),
  changed_at INTEGER NOT NULL,
  command_id TEXT NOT NULL UNIQUE CHECK(length(command_id)=36),
  PRIMARY KEY(studio_id,scope,key,version)
) STRICT;
CREATE TRIGGER setting_values_no_update BEFORE UPDATE ON setting_values BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TRIGGER setting_values_no_delete BEFORE DELETE ON setting_values BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TABLE employee_preferences (
  studio_id TEXT NOT NULL DEFAULT 'main' CHECK(studio_id NOT GLOB '*[^a-z0-9]*' AND length(studio_id) BETWEEN 1 AND 32),
  employee_id TEXT NOT NULL REFERENCES employee_accounts(id),
  version INTEGER NOT NULL CHECK(version>0),
  theme TEXT NOT NULL CHECK(theme IN ('light','dark','system')),
  menu TEXT NOT NULL CHECK(menu IN ('collapsed','wide')),
  actor_id TEXT NOT NULL REFERENCES employee_accounts(id),
  changed_at INTEGER NOT NULL,
  command_id TEXT NOT NULL UNIQUE CHECK(length(command_id)=36),
  PRIMARY KEY(studio_id,employee_id,version)
) STRICT;
CREATE TRIGGER employee_preferences_no_update BEFORE UPDATE ON employee_preferences BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TRIGGER employee_preferences_no_delete BEFORE DELETE ON employee_preferences BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
`;
