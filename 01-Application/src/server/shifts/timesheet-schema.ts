// Issued documents and their source snapshot commit together. Historical issues are append-only.
export const timesheetTables = ['timesheet_approvals'] as const;
export const TIMESHEET_SCHEMA_SQL = `
CREATE TABLE timesheet_approvals (
  employee_id TEXT NOT NULL REFERENCES employee_accounts(id),
  kind TEXT NOT NULL CHECK(kind IN ('week','month')),
  period_start TEXT NOT NULL CHECK(length(period_start)=10),
  version INTEGER NOT NULL CHECK(version>0),
  reviewed_by TEXT NOT NULL REFERENCES employee_accounts(id),
  reviewer_name TEXT NOT NULL,
  approved_at INTEGER NOT NULL,
  source_digest TEXT NOT NULL CHECK(length(source_digest)=64),
  snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json)),
  pdf_de BLOB NOT NULL CHECK(length(pdf_de)>0),
  pdf_ru BLOB NOT NULL CHECK(length(pdf_ru)>0),
  PRIMARY KEY(employee_id,kind,period_start,version)
) STRICT;
CREATE TRIGGER timesheet_version BEFORE INSERT ON timesheet_approvals BEGIN
  SELECT RAISE(ABORT,'CONFLICT') WHERE NEW.version<>1+coalesce((SELECT max(version) FROM timesheet_approvals
    WHERE employee_id=NEW.employee_id AND kind=NEW.kind AND period_start=NEW.period_start),0);
END;
CREATE TRIGGER timesheet_immutable BEFORE UPDATE ON timesheet_approvals BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TRIGGER timesheet_no_delete BEFORE DELETE ON timesheet_approvals BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;`;
