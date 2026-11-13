import { openTreatmentPredicate } from '../processing/treatment-schema';
export const amendmentTables=['shift_amendments','shift_amendment_decisions'] as const;
const pending=(table:string,decision:string)=>`EXISTS (SELECT 1 FROM ${table} r LEFT JOIN ${decision} d ON d.request_id=r.id
 WHERE r.employee_id=NEW.employee_id AND r.shift_start=NEW.shift_start AND d.request_id IS NULL)`;
const latestEnd=(field:string)=>`(SELECT c.${field} FROM shift_corrections c JOIN shift_correction_decisions d ON d.request_id=c.id
 WHERE c.employee_id=b.employee_id AND c.shift_start=b.first AND d.result='approved' ORDER BY c.id DESC LIMIT 1)`;
export const AMENDMENT_SCHEMA_SQL=`
CREATE TABLE shift_amendments (
 id INTEGER PRIMARY KEY, employee_id TEXT NOT NULL REFERENCES employee_accounts(id),
 requested_by TEXT NOT NULL REFERENCES employee_accounts(id), shift_start INTEGER NOT NULL,last_version INTEGER NOT NULL,
 prior_revision INTEGER NOT NULL CHECK(prior_revision>=0),reference_date TEXT NOT NULL,
 edit_json TEXT NOT NULL CHECK(json_valid(edit_json)),before_json TEXT NOT NULL CHECK(json_valid(before_json)),
 after_json TEXT NOT NULL CHECK(json_valid(after_json)),reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 600),
 requested_at INTEGER NOT NULL,command_id TEXT NOT NULL CHECK(length(command_id)=36),fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
 UNIQUE(requested_by,command_id),
 FOREIGN KEY(employee_id,shift_start) REFERENCES shift_events(employee_id,version),
 FOREIGN KEY(employee_id,last_version) REFERENCES shift_events(employee_id,version)
) STRICT;
CREATE INDEX amendments_for_shift ON shift_amendments(employee_id,shift_start,id DESC);
CREATE TABLE shift_amendment_decisions (
 request_id INTEGER PRIMARY KEY REFERENCES shift_amendments(id),actor_id TEXT NOT NULL REFERENCES employee_accounts(id),
 result TEXT NOT NULL CHECK(result IN ('approved','rejected')),note TEXT NOT NULL CHECK(length(note)<=600 AND (result='approved' OR length(trim(note))>0)),
 self_review INTEGER NOT NULL CHECK(self_review IN (0,1)),decided_at INTEGER NOT NULL,command_id TEXT NOT NULL CHECK(length(command_id)=36),
 fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),UNIQUE(actor_id,command_id)
) STRICT;
CREATE TRIGGER amendment_decision_guard BEFORE INSERT ON shift_amendment_decisions BEGIN
 SELECT RAISE(ABORT,'INVALID_DECISION') WHERE NOT EXISTS (SELECT 1 FROM shift_amendments r
 WHERE r.id=NEW.request_id AND r.requested_at<=NEW.decided_at AND NEW.self_review=(r.requested_by=NEW.actor_id OR r.employee_id=NEW.actor_id)
 AND (NEW.self_review=0 OR length(trim(NEW.note))>0));
END;
CREATE TRIGGER amendment_pending BEFORE INSERT ON shift_amendments BEGIN
 SELECT RAISE(ABORT,'CORRECTION_PENDING') WHERE ${pending('shift_amendments','shift_amendment_decisions')} OR ${pending('shift_corrections','shift_correction_decisions')};
 SELECT RAISE(ABORT,'DUPLICATE_REQUEST') WHERE EXISTS (SELECT 1 FROM shift_corrections WHERE id=NEW.id OR (requested_by=NEW.requested_by AND command_id=NEW.command_id));
END;
CREATE TRIGGER end_checks_amendment BEFORE INSERT ON shift_corrections BEGIN
 SELECT RAISE(ABORT,'CORRECTION_PENDING') WHERE ${pending('shift_amendments','shift_amendment_decisions')};
 SELECT RAISE(ABORT,'DUPLICATE_REQUEST') WHERE EXISTS (SELECT 1 FROM shift_amendments WHERE id=NEW.id OR (requested_by=NEW.requested_by AND command_id=NEW.command_id));
END;
${amendmentTables.map(name=>`CREATE TRIGGER ${name}_immutable BEFORE UPDATE ON ${name} BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TRIGGER ${name}_no_delete BEFORE DELETE ON ${name} BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;`).join('\n')}
CREATE VIEW approved_shift_amendments AS
 SELECT a.* FROM shift_amendments a JOIN shift_amendment_decisions d ON d.request_id=a.id AND d.result='approved'
 WHERE NOT EXISTS(SELECT 1 FROM shift_amendments n JOIN shift_amendment_decisions nd ON nd.request_id=n.id AND nd.result='approved'
 WHERE n.employee_id=a.employee_id AND n.shift_start=a.shift_start AND n.id>a.id);
CREATE VIEW effective_shift_marks AS
 SELECT b.employee_id,b.first,b.version,b.position,b.action,
 CASE WHEN b.action='end' THEN coalesce(${latestEnd('proposed_end')},b.at) ELSE b.at END at,
 max(b.amendment,coalesce(${latestEnd('id')},0)) revision FROM (
 SELECT e.employee_id,e.shift_start first,e.version,0 position,e.kind action,e.occurred_at at,coalesce(a.id,0) amendment
 FROM shift_events e LEFT JOIN approved_shift_amendments a ON a.employee_id=e.employee_id AND a.shift_start=e.shift_start
 WHERE a.id IS NULL OR e.version>a.last_version UNION ALL
 SELECT a.employee_id,a.shift_start,a.last_version,CAST(j.key AS INTEGER),j.value->>'$.action',j.value->>'$.at',a.id
 FROM approved_shift_amendments a,json_each(a.after_json) j
 ) b;
DROP TRIGGER shift_transition;
CREATE TRIGGER shift_transition BEFORE INSERT ON shift_events BEGIN
 SELECT RAISE(ABORT,'SHIFT_TRANSITION') WHERE NEW.version<>1+coalesce((SELECT max(version) FROM shift_events WHERE employee_id=NEW.employee_id),0)
 OR (NEW.kind='start')<>(NEW.shift_start=NEW.version) OR (NEW.version=1 AND NEW.kind<>'start')
 OR (NEW.version>1 AND NOT EXISTS (SELECT 1 FROM (SELECT * FROM effective_shift_marks WHERE employee_id=NEW.employee_id ORDER BY version DESC,position DESC LIMIT 1) p
 WHERE p.at<=NEW.occurred_at AND ((p.action='end' AND NEW.kind='start') OR (p.first=NEW.shift_start AND (
 (p.action IN ('start','resume') AND NEW.kind IN ('break','end')) OR (p.action='break' AND NEW.kind IN ('resume','end')))))));
 SELECT RAISE(ABORT,'ACTIVE_SERVICE') WHERE NEW.kind IN ('break','end') AND EXISTS (SELECT 1 FROM treatment_events t WHERE t.worker_id=NEW.employee_id AND ${openTreatmentPredicate});
 SELECT RAISE(ABORT,'CLOCK_CONFLICT') WHERE EXISTS (SELECT 1 FROM treatment_events t WHERE t.worker_id=NEW.employee_id AND t.occurred_at>NEW.occurred_at);
END;
DROP TRIGGER treatment_on_shift;
CREATE TRIGGER treatment_on_shift BEFORE INSERT ON treatment_events WHEN NEW.kind IN ('start','resume') BEGIN
 SELECT RAISE(ABORT,'SHIFT_REQUIRED') WHERE NOT EXISTS (SELECT 1 FROM (SELECT action,at FROM effective_shift_marks WHERE employee_id=NEW.worker_id ORDER BY version DESC,position DESC LIMIT 1)
 WHERE action IN ('start','resume') AND at<=NEW.occurred_at);
END;`;
