import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { createAccessTestRoot } from '../support/access-test-root';
import { openAccessDatabase } from '../../src/server/database/access-database';
import { shiftControlTables } from '../../src/server/shifts/control-schema';
import { OpenShiftsError, upgradeShiftControl } from '../../scripts/upgrade-shift-control';

// F74 / schema 41 (owner approval 11.12.2026). Synthetic employees only, isolated test roots.
const roots: ReturnType<typeof createAccessTestRoot>[] = [];
afterEach(() => { for (const root of roots.splice(0)) root.cleanup(); });
const employee = (db: Database.Database, id: string, name = 'TEST ' + id) => db.prepare("INSERT INTO employee_accounts(id,login,display_name,locale,active,version,auth_version,created_at,updated_at) VALUES(?,?,?,'de',1,1,1,1,1)").run(id, id, name);
const mark = (db: Database.Database, id: string, version: number, kind: string, at: number, first = 1) =>
  db.prepare('INSERT INTO shift_events(employee_id,version,shift_start,kind,occurred_at,command_id) VALUES(?,?,?,?,?,?)').run(id, version, first, kind, at, randomUUID());
function database() {
  const root = createAccessTestRoot(); roots.push(root);
  const connection = openAccessDatabase(root.settings), db = connection.sqlite;
  employee(db, 'worker'); employee(db, 'lead');
  mark(db, 'worker', 1, 'start', 1_000);
  db.prepare("INSERT INTO shift_plans(employee_id,shift_start,berlin_day,kind,planned_start,planned_end,settings_version,created_at,command_id) VALUES('worker',1,'2027-01-04','workday',900,5000,0,1000,?)").run(randomUUID());
  return { db, close: () => connection.close() };
}
const addCase = (db: Database.Database, values: Partial<Record<string, unknown>> = {}) => {
  const row = { id: randomUUID(), origin: 'request', from_at: 5000, until_at: 6000, reason_code: 'urgent', reasons_version: 0, created_by: 'worker', previous_case_id: null, ...values };
  db.prepare('INSERT INTO overtime_cases(id,employee_id,shift_start,origin,from_at,until_at,reason_code,reasons_version,created_by,created_at,previous_case_id,command_id) VALUES(?,?,1,?,?,?,?,?,?,1000,?,?)')
    .run(row.id, 'worker', row.origin, row.from_at, row.until_at, row.reason_code, row.reasons_version, row.created_by, row.previous_case_id, randomUUID());
  return row.id as string;
};
const decide = (db: Database.Database, caseId: string, version: number, by: string, as: 'manager' | 'deputy', values: Partial<Record<string, unknown>> = {}) => {
  const row = { decision: 'approved', until_at: null, self_review: 0, comment: null, settings_version: as === 'deputy' ? 1 : null, ...values };
  db.prepare('INSERT INTO overtime_decisions(case_id,version,decision,until_at,decided_by,self_review,comment,decided_at,decided_as,settings_version,closed_shift,command_id) VALUES(?,?,?,?,?,?,?,2000,?,?,0,?)')
    .run(caseId, version, row.decision, row.until_at, by, row.self_review, row.comment, as, row.settings_version, randomUUID());
};

describe('schema 41', () => {
  it('keeps every row of every new table: updates and deletes are refused', () => {
    const { db, close } = database();
    try {
      const id = addCase(db);
      decide(db, id, 1, 'lead', 'manager');
      for (const table of ['shift_plans', 'overtime_cases', 'overtime_decisions']) {
        expect(() => db.prepare(`UPDATE ${table} SET created_at=1`.replace('created_at', table === 'overtime_decisions' ? 'decided_at' : 'created_at')).run(), table).toThrow(/IMMUTABLE/);
        expect(() => db.prepare(`DELETE FROM ${table}`).run(), table).toThrow(/IMMUTABLE/);
      }
      const triggers = db.prepare<[], { name: string }>("SELECT name FROM sqlite_schema WHERE type='trigger'").all().map(row => row.name);
      for (const table of shiftControlTables) expect(triggers, table).toEqual(expect.arrayContaining([`${table}_no_update`, `${table}_no_delete`]));
    } finally { close(); }
  });

  it('accepts a planned window only for a start mark and only with a consistent kind', () => {
    const { db, close } = database();
    try {
      mark(db, 'worker', 2, 'end', 2_000);
      const plan = (version: number, kind: string, start: number | null, end: number | null) => db.prepare('INSERT INTO shift_plans(employee_id,shift_start,berlin_day,kind,planned_start,planned_end,settings_version,created_at,command_id) VALUES(?,?,?,?,?,?,0,1,?)').run('worker', version, '2027-01-04', kind, start, end, randomUUID());
      expect(() => plan(2, 'off-hours', null, null)).toThrow(/INVALID_PLAN|FOREIGN KEY/);
      mark(db, 'worker', 3, 'start', 3_000, 3);
      expect(() => plan(3, 'workday', 10, null)).toThrow(/CHECK constraint/);
      expect(() => plan(3, 'workday', 10, 10)).toThrow(/CHECK constraint/);
      expect(() => plan(3, 'off-hours', 10, 20)).toThrow(/CHECK constraint/);
      expect(() => db.prepare("INSERT INTO shift_plans(studio_id,employee_id,shift_start,berlin_day,kind,settings_version,created_at,command_id) VALUES('main!x','worker',3,'2027-01-04','off-hours',0,1,?)").run(randomUUID())).toThrow(/CHECK constraint/);
      plan(3, 'off-hours', null, null);
    } finally { close(); }
  });

  it('requires author and reason for a request and none for a case the system opens', () => {
    const { db, close } = database();
    try {
      expect(() => addCase(db, { reason_code: null })).toThrow(/CHECK constraint/);
      expect(() => addCase(db, { origin: 'early-start', from_at: 900, until_at: 1000 })).toThrow(/CHECK constraint/);
      expect(() => addCase(db, { until_at: 5000 })).toThrow(/CHECK constraint/);
      expect(() => addCase(db, { origin: 'extension' })).toThrow(/CHECK constraint/);
      const first = addCase(db);
      addCase(db, { origin: 'extension', previous_case_id: first, from_at: 6000, until_at: 7000 });
      addCase(db, { origin: 'early-start', from_at: 900, until_at: 1000, reason_code: null, reasons_version: null, created_by: null });
    } finally { close(); }
  });

  it('numbers decisions in order and keeps a deputy from deciding their own overtime', () => {
    const { db, close } = database();
    try {
      const id = addCase(db);
      expect(() => decide(db, id, 2, 'lead', 'manager')).toThrow(/CONFLICT/);
      expect(() => decide(db, id, 1, 'worker', 'deputy')).toThrow(/INVALID_DECISION/);
      expect(() => decide(db, id, 1, 'worker', 'manager')).toThrow(/INVALID_DECISION/);
      expect(() => decide(db, id, 1, 'lead', 'manager', { decision: 'rejected' })).toThrow(/CHECK constraint/);
      expect(() => decide(db, id, 1, 'lead', 'manager', { decision: 'changed' })).toThrow(/CHECK constraint/);
      expect(() => decide(db, id, 1, 'lead', 'deputy', { settings_version: null })).toThrow(/CHECK constraint/);
      decide(db, id, 1, 'lead', 'deputy');
      expect(() => decide(db, id, 1, 'lead', 'manager')).toThrow(/CONFLICT|UNIQUE|PRIMARY/);
      decide(db, id, 2, 'worker', 'manager', { self_review: 1, comment: 'TEST self review', decision: 'changed', until_at: 5500 });
    } finally { close(); }
  });

  it('links an automatic close only to the end mark the system wrote', () => {
    const { db, close } = database();
    try {
      mark(db, 'worker', 2, 'end', 5_000);
      const closure = (version: number, closedAt: number, basis = 'planned-end') => db.prepare("INSERT INTO shift_auto_closures(employee_id,end_version,shift_start,basis,due_at,closed_at,late,created_at,command_id) VALUES('worker',?,1,?,5000,?,0,6000,?)").run(version, basis, closedAt, randomUUID());
      expect(() => closure(1, 1_000)).toThrow(/INVALID_CLOSURE/);
      expect(() => closure(2, 4_000)).toThrow(/INVALID_CLOSURE/);
      expect(() => closure(2, 5_000, 'overtime-end')).toThrow(/CHECK constraint/);
      closure(2, 5_000);
      expect(() => closure(2, 5_000)).toThrow(/UNIQUE|PRIMARY/);
    } finally { close(); }
  });

  it('allows the register and the weeks only in the month review and "viewed" only for ArbZG and the register', () => {
    const { db, close } = database();
    try {
      const markItem = (kind: string, item: string, state: string, version = 1) => db.prepare("INSERT INTO review_marks(period_kind,period_start,item,version,state,records_seen,fingerprint,marked_by,marked_as,marked_at,command_id) VALUES(?,'2027-01-04',?,?,?,0,?,'lead','manager',1,?)").run(kind, item, version, state, 'a'.repeat(64), randomUUID());
      expect(() => markItem('week', 'register', 'viewed')).toThrow(/CHECK constraint/);
      expect(() => markItem('month', 'shifts', 'checked')).toThrow(/CHECK constraint/);
      expect(() => markItem('week', 'arbzg', 'checked')).toThrow(/CHECK constraint/);
      expect(() => markItem('week', 'shifts', 'checked', 2)).toThrow(/CONFLICT/);
      markItem('week', 'shifts', 'checked'); markItem('week', 'arbzg', 'viewed'); markItem('month', 'register', 'viewed'); markItem('week', 'shifts', 'checked', 2);
    } finally { close(); }
  });
});

describe('shift-control:upgrade', () => {
  it('refuses while a shift is open and names who is on shift and since when', async () => {
    const old = createAccessTestRoot({ schemaVersion: 40 }); roots.push(old);
    const db = new Database(old.settings.databasePath);
    try { employee(db, 'worker', 'TEST Anna'); mark(db, 'worker', 1, 'start', Date.UTC(2027, 0, 4, 7)); } finally { db.close(); }
    const before = new Database(old.settings.databasePath, { readonly: true });
    const version = before.pragma('user_version', { simple: true }); before.close();
    const error = await upgradeShiftControl(old.settings, 'test').catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(OpenShiftsError);
    expect((error as OpenShiftsError).shifts).toEqual([{ name: 'TEST Anna', since: Date.UTC(2027, 0, 4, 7) }]);
    const after = new Database(old.settings.databasePath, { readonly: true });
    try { expect([version, after.pragma('user_version', { simple: true })]).toEqual([40, 40]); } finally { after.close(); }
  });

  it('upgrades once every shift is closed and keeps the earlier rows', async () => {
    const old = createAccessTestRoot({ schemaVersion: 40 }); roots.push(old);
    const db = new Database(old.settings.databasePath);
    try { employee(db, 'worker'); mark(db, 'worker', 1, 'start', 1_000); mark(db, 'worker', 2, 'end', 2_000); } finally { db.close(); }
    expect(await upgradeShiftControl(old.settings, 'test')).toMatchObject({ schemaBefore: 40, schemaAfter: 41, previousRowsPreserved: true, restoredBackup: true, foreignKeyViolations: 0 });
    expect(await upgradeShiftControl(old.settings, 'test')).toMatchObject({ result: 'existing', schemaAfter: 41 });
  });
});
