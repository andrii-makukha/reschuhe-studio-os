import { randomBytes, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAccessTestRoot } from '../support/access-test-root';
import { reviewedShelves } from '../support/intake-shelves';
import { ensureTestShelf } from '../support/intake-shelf-fixture';
import { createStaffAccess } from '../../src/server/staff-access/staff-access-service';
import { shiftAction } from '../../src/server/shifts/service';
import { closeDueShifts, AUTO_PAUSE_REASON } from '../../src/server/shifts/control';
import { openAccessDatabase } from '../../src/server/database/access-database';
import { changeSetting } from '../../src/server/settings/settings-store';
import { createCustomerWorkspace } from '../../src/server/customer-workspace/customer-service';
import { createOrderWorkspace } from '../../src/server/order-workspace/order-service';
import { createOrderPricing } from '../../src/server/service-pricing/pricing-service';
import { processingAction } from '../../src/server/processing/responsibility';
import { readProcessingQueue } from '../../src/server/processing/queue';
import type { ShiftReceipt, ShiftView } from '../../src/shifts/shift-contract';
import type { OvertimeCase } from '../../src/shifts/control-contract';

// F74 (owner decisions 11.12.2026). Synthetic employees in isolated roots; Monday 04.01.2027 is a working day, 08:00-17:00 Berlin = 07:00-16:00 UTC.
const hour = 3_600_000, minute = 60_000, second = 1000, identity = 'shift-control-tests', pass = () => randomBytes(24).toString('base64url');
const at = (iso: string) => Date.parse(iso);
const MONDAY = at('2027-01-04T07:00:00Z'), END = at('2027-01-04T16:00:00Z');
let fixture: ReturnType<typeof createAccessTestRoot>;
beforeEach(() => { fixture = createAccessTestRoot(); });
afterEach(() => fixture.cleanup());

async function roster(t = MONDAY - 2 * hour) {
  const auth = createStaffAccess(fixture.settings, { runtimeInstanceId: identity, now: () => t, policy: { absoluteMs: 30 * 24 * hour, idleMs: 30 * 24 * hour } });
  const password = pass();
  await auth.bootstrapAdministrator({ login: 'owner', password, displayName: 'TEST Leitung', roles: ['Admin', 'Management'], locale: 'de' });
  const owner = await auth.login({ login: 'owner', password });
  const add = async (login: string) => {
    const temp = pass(), secret = pass();
    const person = await auth.createEmployee(owner.token, { login, displayName: 'TEST ' + login, locale: 'de', roles: ['ProcessingEmployee'], password: temp, commandId: randomUUID() });
    const first = await auth.login({ login, password: temp });
    await auth.changeOwnPassword(first.token, { currentPassword: temp, newPassword: secret, commandId: randomUUID() });
    return { id: person.id, token: (await auth.login({ login, password: secret })).token, login, password: secret };
  };
  const ownerId = (await auth.getSession(owner.token))?.employee?.id ?? '';
  return { owner: { ...owner, id: ownerId }, a: await add('master-a'), b: await add('master-b'), auth };
}
const operation = (token: string, body: Record<string, unknown>, time: number) => shiftAction(fixture.settings, identity, token, body, time);
const mark = (token: string, action: string, expectedVersion: number, time: number) => operation(token, { action, expectedVersion, commandId: randomUUID() }, time) as ShiftReceipt;
const view = (token: string, time: number) => operation(token, { action: 'view' }, time) as ShiftView;
const request = (token: string, time: number, until: number, reason = 'urgent', text: string | null = null) => operation(token, { action: 'overtime', until, reason, text, commandId: randomUUID() }, time) as OvertimeCase;
const decide = (token: string, time: number, item: OvertimeCase, decision: string, values: { until?: number; comment?: string } = {}) =>
  operation(token, { action: 'decide', caseId: item.id, decision, until: values.until ?? null, comment: values.comment ?? null, expectedVersion: item.version, commandId: randomUUID() }, time) as OvertimeCase;
function sql<T>(text: string, ...values: unknown[]) {
  const connection = openAccessDatabase(fixture.settings);
  try { return connection.sqlite.prepare(text).all(...values) as T[]; } finally { connection.close(); }
}
function setting(actor: string, key: string, value: unknown, expectedVersion = 0, now?: number) {
  const connection = openAccessDatabase(fixture.settings);
  try { return changeSetting(connection.sqlite, actor, { key, value, expectedVersion, commandId: randomUUID() }, now); } finally { connection.close(); }
}
const ends = (id: string) => sql<{ occurred_at: number }>("SELECT occurred_at FROM shift_events WHERE employee_id=? AND kind='end' ORDER BY version", id).map(row => row.occurred_at);

describe('planned window and automatic close', () => {
  it('records the plan at the start, opens an early-start case and closes exactly at the planned end', async () => {
    const { a } = await roster();
    mark(a.token, 'start', 0, MONDAY - 30 * minute);
    expect(sql('SELECT kind,berlin_day,planned_start,planned_end FROM shift_plans')).toEqual([{ kind: 'workday', berlin_day: '2027-01-04', planned_start: MONDAY, planned_end: END }]);
    const before = view(a.token, END - 5 * minute);
    expect(before.control).toMatchObject({ plan: { kind: 'workday', start: MONDAY, end: END }, due: { at: END, basis: 'planned-end' }, warningMinutes: 5, sound: true });
    expect(before.control.cases.map(item => [item.origin, item.from, item.until, item.status])).toEqual([['early-start', MONDAY - 30 * minute, MONDAY, 'pending']]);
    const after = view(a.token, END + 40 * second);
    expect(after).toMatchObject({ state: 'off' });
    expect(after.control.lastClosure).toEqual({ at: END, dueAt: END, basis: 'planned-end', late: false, pausedServices: 0 });
    expect(ends(a.id)).toEqual([END]);
  });

  it('closes late after the Mac was off: at the due time, or at the last mark written after it', async () => {
    const { a, b } = await roster();
    mark(a.token, 'start', 0, MONDAY); mark(b.token, 'start', 0, MONDAY);
    // A general task written directly after the due time stands for a mark made while no check ran.
    sql("INSERT INTO general_work_events(employee_id,version,shift_version,category,at,command_id) VALUES(?,1,1,'cleaning',?,?) RETURNING 1", b.id, END + 20 * minute, randomUUID());
    expect(view(a.token, END + 3 * hour).control.lastClosure).toMatchObject({ at: END, dueAt: END, late: true });
    expect(ends(b.id)).toEqual([END + 20 * minute]);
    expect(sql('SELECT due_at,closed_at,late FROM shift_auto_closures WHERE employee_id=?', b.id)).toEqual([{ due_at: END, closed_at: END + 20 * minute, late: 1 }]);
  });

  it('race: a manual close in the same second as the automatic one gives one end mark and no error', async () => {
    const { a, b } = await roster();
    mark(a.token, 'start', 0, MONDAY); mark(b.token, 'start', 0, MONDAY);
    expect(mark(a.token, 'end', 1, END)).toMatchObject({ action: 'end', version: 2, at: END });
    expect(ends(a.id)).toEqual([END]);
    expect(sql('SELECT count(*) n FROM shift_auto_closures WHERE employee_id=?', a.id)).toEqual([{ n: 1 }]);
    // The employee was first by a moment: no automatic mark at all.
    expect(mark(b.token, 'end', 1, END - second)).toMatchObject({ version: 2, at: END - second });
    view(b.token, END + minute);
    expect(sql('SELECT count(*) n FROM shift_auto_closures WHERE employee_id=?', b.id)).toEqual([{ n: 0 }]);
  });

  it('does not close twice after a restart or when the timer and a read both check', async () => {
    const { a } = await roster();
    mark(a.token, 'start', 0, MONDAY);
    const pass1 = openAccessDatabase(fixture.settings), pass2 = openAccessDatabase(fixture.settings);
    try {
      expect(pass1.sqlite.transaction(() => closeDueShifts(pass1.sqlite, END + minute)).immediate()).toHaveLength(1);
      expect(pass2.sqlite.transaction(() => closeDueShifts(pass2.sqlite, END + 2 * minute)).immediate()).toEqual([]);
    } finally { pass1.close(); pass2.close(); }
    view(a.token, END + hour);
    expect(ends(a.id)).toEqual([END]);
  });

  it('closes an open break together with the shift', async () => {
    const { a } = await roster();
    mark(a.token, 'start', 0, MONDAY); mark(a.token, 'break', 1, END - 10 * minute);
    expect(view(a.token, END + minute)).toMatchObject({ state: 'off', day: { workMs: 9 * hour - 10 * minute, breakMs: 10 * minute } });
  });
});

describe('overtime', () => {
  it('requires a reason and a text for "other", and keeps the shift open past the planned end while pending', async () => {
    const { a, owner } = await roster();
    mark(a.token, 'start', 0, MONDAY);
    expect(() => request(a.token, END - 4 * minute, END + hour, 'unknown')).toThrow('INVALID_INPUT');
    expect(() => request(a.token, END - 4 * minute, END + hour, 'other')).toThrow('INVALID_INPUT');
    expect(() => request(a.token, END - 4 * minute, at('2027-01-04T23:00:00Z'))).toThrow('INVALID_INPUT');
    const item = request(a.token, END - 4 * minute, END + hour, 'other', 'TEST Kunde wartet');
    expect(item).toMatchObject({ origin: 'request', from: END, until: END + hour, status: 'pending', reasonCode: 'other', reasonText: 'TEST Kunde wartet' });
    expect(() => request(a.token, END - 3 * minute, END + 2 * hour)).toThrow('CONFLICT');
    expect(view(a.token, END + 30 * minute)).toMatchObject({ state: 'working', control: { due: { at: END + hour, basis: 'pending-until' } } });
    // Unanswered: the shift closes at the requested end; a later decision changes only the status, not the close.
    expect(view(a.token, END + hour + minute).control.lastClosure).toMatchObject({ at: END + hour, basis: 'pending-until' });
    const decided = decide(owner.token, END + 2 * hour, item, 'approved');
    expect(decided).toMatchObject({ status: 'approved', decision: { as: 'manager' } });
    expect(ends(a.id)).toEqual([END + hour]);
    expect(sql('SELECT closed_shift FROM overtime_decisions')).toEqual([{ closed_shift: 0 }]);
  });

  it('approves, changes and extends; a changed end already past closes the shift at the decision', async () => {
    const { a, owner } = await roster();
    mark(a.token, 'start', 0, MONDAY);
    const first = request(a.token, END - 4 * minute, END + hour);
    decide(owner.token, END - 2 * minute, first, 'approved');
    expect(view(a.token, END + 10 * minute).control.due).toEqual({ at: END + hour, basis: 'overtime-end', caseId: first.id });
    const extension = request(a.token, END + 50 * minute, END + 2 * hour);
    expect(extension).toMatchObject({ origin: 'extension', from: END + hour });
    const changed = decide(owner.token, END + 55 * minute, extension, 'changed', { until: END + 90 * minute });
    expect(changed).toMatchObject({ status: 'changed', decision: { until: END + 90 * minute } });
    const again = decide(owner.token, END + 100 * minute, changed, 'changed', { until: END + 95 * minute });
    expect(again.version).toBe(2);
    expect(ends(a.id)).toEqual([END + 100 * minute]);
    expect(sql('SELECT basis,due_at,closed_at FROM shift_auto_closures')).toEqual([{ basis: 'overtime-end', due_at: END + 100 * minute, closed_at: END + 100 * minute }]);
  });

  it('rejected after the planned end closes at the decision; rejected before it leaves the normal close', async () => {
    const { a, b, owner } = await roster();
    mark(a.token, 'start', 0, MONDAY); mark(b.token, 'start', 0, MONDAY);
    const late = request(a.token, END - 4 * minute, END + hour);
    expect(() => decide(owner.token, END + 20 * minute, late, 'rejected')).toThrow('INVALID_INPUT');
    decide(owner.token, END + 20 * minute, late, 'rejected', { comment: 'TEST nicht nötig' });
    expect(ends(a.id)).toEqual([END + 20 * minute]);
    expect(sql('SELECT basis FROM shift_auto_closures WHERE employee_id=?', a.id)).toEqual([{ basis: 'rejected-overtime' }]);
    const early = request(b.token, END - 30 * minute, END + hour);
    decide(owner.token, END - 20 * minute, early, 'rejected', { comment: 'TEST bitte pünktlich' });
    expect(view(b.token, END - 10 * minute).control.due).toMatchObject({ at: END, basis: 'planned-end' });
  });

  it('first answer wins: a second decision on the same version is a conflict', async () => {
    const { a, owner } = await roster();
    mark(a.token, 'start', 0, MONDAY);
    const item = request(a.token, END - 4 * minute, END + hour);
    decide(owner.token, END - 3 * minute, item, 'approved');
    expect(() => decide(owner.token, END - 3 * minute, item, 'rejected', { comment: 'TEST' })).toThrow('CONFLICT');
  });
});

describe('outside working hours', () => {
  it('starts on Saturday as off-hours and closes after 10 hours of work, breaks not counted', async () => {
    const { a } = await roster();
    const saturday = at('2027-01-09T07:00:00Z');
    mark(a.token, 'start', 0, saturday); mark(a.token, 'break', 1, saturday + 2 * hour); mark(a.token, 'resume', 2, saturday + 3 * hour);
    const open = view(a.token, saturday + 4 * hour);
    expect(open.control.plan).toMatchObject({ kind: 'off-hours', start: null, end: null });
    expect(open.control.cases.map(item => item.origin)).toEqual(['off-hours']);
    expect(open.control.due).toMatchObject({ at: saturday + 11 * hour, basis: 'off-hours-limit' });
    expect(view(a.token, saturday + 12 * hour).control.lastClosure).toMatchObject({ at: saturday + 11 * hour, basis: 'off-hours-limit' });
  });

  it('closes at 23:59 when that comes first, and treats a holiday (06.01.2027) as outside working hours', async () => {
    const { a } = await roster();
    const evening = at('2027-01-06T19:00:00Z');
    mark(a.token, 'start', 0, evening);
    expect(view(a.token, evening + hour).control).toMatchObject({ plan: { kind: 'off-hours' }, today: { workday: false, holiday: 'epiphany' }, due: { at: at('2027-01-06T22:59:00Z') } });
  });
});

describe('deputy', () => {
  it('sees a case at once when no manager is on shift, never decides their own, and the role is stored', async () => {
    const { a, b, owner } = await roster();
    setting(owner.id, 'roles.deputies', [{ employeeId: b.id, rights: ['overtime', 'corrections'] }]);
    mark(a.token, 'start', 0, MONDAY); mark(b.token, 'start', 0, MONDAY);
    const item = request(a.token, END - 4 * minute, END + hour);
    expect(decide(b.token, END - 3 * minute, item, 'approved')).toMatchObject({ decision: { as: 'deputy' } });
    expect(sql('SELECT decided_as,settings_version FROM overtime_decisions')).toEqual([{ decided_as: 'deputy', settings_version: 1 }]);
    const own = request(b.token, END - 2 * minute, END + hour);
    expect(() => decide(b.token, END - minute, own, 'approved')).toThrow('FORBIDDEN');
    expect(() => decide(a.token, END - minute, own, 'approved')).toThrow('FORBIDDEN');
  });

  it('waits for the escalation time while a manager is on shift, unless every manager is marked absent', async () => {
    const { a, b, owner } = await roster();
    setting(owner.id, 'roles.deputies', [{ employeeId: b.id, rights: ['overtime'] }]);
    mark(owner.token, 'start', 0, MONDAY); mark(a.token, 'start', 0, MONDAY);
    const item = request(a.token, END - 40 * minute, END + hour);
    expect(() => decide(b.token, END - 20 * minute, item, 'approved')).toThrow('FORBIDDEN');
    setting(owner.id, 'roles.manager-absences', [{ employeeId: owner.id, from: '2027-01-04', to: '2027-01-05', label: 'TEST Termin' }]);
    expect(decide(b.token, END - 20 * minute, item, 'approved')).toMatchObject({ decision: { as: 'deputy' } });
  });
});

describe('running service', () => {
  it('pauses the service at the same moment with the system reason, then closes the shift', async () => {
    const { a, owner } = await roster();
    const opts = { runtimeInstanceId: identity, now: () => MONDAY };
    const customer = createCustomerWorkspace(fixture.settings, opts), orders = createOrderWorkspace(fixture.settings, opts), pricing = createOrderPricing(fixture.settings, opts);
    const token = owner.token, id = randomUUID;
    const client = customer.createPrivateCustomer(token, { displayName: 'TEST private', commandId: id() });
    const order = orders.createDraft(token, { accountId: client.accountId, kind: 'B2C', commandId: id() });
    orders.addItem(token, { id: order.orderId, expectedVersion: order.version, mode: 'new', unit: 'pair', quantity: 1, category: 'Schuh', description: 'TEST intake', conditionNote: 'TEST intake inspection', commandId: id() });
    const review = orders.reviewOrder(token, { id: order.orderId });
    const intake = orders.registerOrder(token, { id: order.orderId, expectedVersion: review.versions.order, expectedCustomerVersion: review.versions.customer, reviewDigest: review.reviewDigest, intakeShelves: reviewedShelves(review, ensureTestShelf(fixture.settings, identity, token, MONDAY)), commandId: id() });
    const service = pricing.createService(token, { nameDe: 'TEST Pflege', nameRu: 'TEST Уход', descriptionDe: 'TEST', descriptionRu: 'TEST', direction: 'care', units: ['pair'], categories: [], status: 'active', code: 'TEST_SHOE', commandId: id() });
    const tax = pricing.saveTaxConfiguration(token, { code: 'TEST_TAX', expectedVersion: 0, label: 'TEST', mode: 'vat', rate: '19', reason: 'TEST fixture', active: true, commandId: id() });
    const price = pricing.publishPrice(token, { serviceId: service.entityId, kind: 'B2C', unit: 'pair', amount: '9,99', basis: 'GROSS', taxConfigurationId: tax.entityId, sourceNote: 'TEST', active: true, expectedVersion: 0, commandId: id() });
    const draft = pricing.createCommercialDraft(token, { orderId: order.orderId, expectedOrderVersion: intake.version, commandId: id() });
    const item = orders.getOrder(token, { id: order.orderId }).items[0]!;
    pricing.addLine(token, { orderId: order.orderId, expectedVersion: draft.version, orderItemId: item.id, serviceId: service.entityId, priceVersionId: price.entityId, commandId: id() });
    const final = pricing.reviewPricing(token, { orderId: order.orderId });
    pricing.acceptPricing(token, { commandId: id(), orderId: order.orderId, expectedVersion: final.draftVersion, expectedOrderVersion: final.orderVersion, reviewDigest: final.reviewDigest, agreementMethod: 'phone', agreementParty: 'TEST Customer', agreementBasis: 'TEST handover', agreementConfirmed: true });
    const lot = readProcessingQueue(fixture.settings, identity, token, {}, MONDAY).lots[0]!, lineId = lot.services[0]!.lineId;
    mark(a.token, 'start', 0, MONDAY);
    processingAction(fixture.settings, identity, a.token, { action: 'claim', lotId: lot.id, expectedVersion: 0, commandId: id() }, MONDAY);
    processingAction(fixture.settings, identity, a.token, { action: 'start', expectedVersion: 0, lotId: lot.id, lineId, assignmentVersion: 1, commandId: id() }, END - hour);
    expect(view(a.token, END + minute).control.lastClosure).toMatchObject({ at: END, pausedServices: 1 });
    expect(sql("SELECT kind,occurred_at,credit_ms,reason,actor_id FROM treatment_events WHERE kind='pause'")).toEqual([{ kind: 'pause', occurred_at: END, credit_ms: hour, reason: AUTO_PAUSE_REASON, actor_id: a.id }]);
    expect(sql('SELECT employee_id,end_version FROM shift_auto_pauses')).toEqual([{ employee_id: a.id, end_version: 2 }]);
  });
});

describe('attention and review', () => {
  const review = (token: string, time: number, body: Record<string, unknown>) => operation(token, body, time) as import('../../src/shifts/control-contract').ReviewView;
  const attention = (token: string, time: number) => operation(token, { action: 'attention' }, time) as import('../../src/shifts/control-contract').ShiftAttention;

  it('shows the leadership one row per employee, day and kind; nothing for an employee without rights', async () => {
    const { a, b, owner } = await roster();
    mark(a.token, 'start', 0, MONDAY - 20 * minute); mark(b.token, 'start', 0, MONDAY);
    view(a.token, END + 40 * second);
    const rows = attention(owner.token, END + 10 * minute);
    expect(rows.role).toBe('manager');
    expect(rows.cases.map(item => [item.employeeName, item.origin])).toEqual([['TEST master-a', 'early-start']]);
    expect(rows.closures.map(row => [row.name, row.kind, row.count, row.at])).toEqual([['TEST master-a', 'auto', 1, END], ['TEST master-b', 'auto', 1, END]]);
    expect(rows.arbzg.map(row => [row.name, row.kind])).toEqual([['TEST master-a', 'break-9'], ['TEST master-b', 'break-6']]);
    expect(attention(a.token, END + 10 * minute)).toMatchObject({ role: null, cases: [], closures: [] });
  });

  it('keeps one weekly review row until every item is marked and the week is closed; a new record reopens an item', async () => {
    const { a, owner } = await roster();
    mark(a.token, 'start', 0, MONDAY); view(a.token, END + minute);
    const nextMonday = MONDAY + 7 * 24 * hour + 2 * hour; // 10:00 Berlin, after the weekly time 09:00
    expect(attention(owner.token, nextMonday).reviews.filter(row => row.kind === 'week')).toEqual([{ kind: 'week', start: '2027-01-04', open: 5 }]);
    let week = review(owner.token, nextMonday, { action: 'review', kind: 'week', start: '2027-01-04' });
    expect(week.items.map(item => [item.item, item.records, item.open, item.state])).toEqual([['shifts', 1, 0, 'open'], ['overtime', 0, 0, 'open'], ['corrections', 0, 0, 'open'], ['arbzg', 1, 0, 'open'], ['timesheets', 1, 1, 'open']]);
    for (const item of week.items.filter(row => row.item !== 'timesheets')) week = review(owner.token, nextMonday, { action: 'review-mark', kind: 'week', start: '2027-01-04', item: item.item, expectedVersion: item.version, commandId: randomUUID() });
    expect(() => review(owner.token, nextMonday, { action: 'review-mark', kind: 'week', start: '2027-01-04', item: 'timesheets', expectedVersion: 0, commandId: randomUUID() })).toThrow('CONFLICT');
    expect(() => review(owner.token, nextMonday, { action: 'review-close', kind: 'week', start: '2027-01-04', expectedVersion: 0, commandId: randomUUID() })).toThrow('CONFLICT');
    expect(week.items.find(item => item.item === 'arbzg')?.state).toBe('viewed');
    // A backdated record in the period reopens the item it belongs to.
    sql("INSERT INTO overtime_cases(id,employee_id,shift_start,origin,from_at,until_at,created_at,command_id) VALUES(?,?,1,'off-hours',?,?,?,?) RETURNING 1", randomUUID(), a.id, MONDAY + hour, MONDAY + 2 * hour, nextMonday, randomUUID());
    expect(review(owner.token, nextMonday, { action: 'review', kind: 'week', start: '2027-01-04' }).items.find(item => item.item === 'overtime')).toMatchObject({ state: 'reopened', open: 1 });
    expect(() => review(a.token, nextMonday, { action: 'review', kind: 'week', start: '2027-01-04' })).toThrow('FORBIDDEN');
  });

  it('asks in December to check next year\'s holidays, once a day until confirmed', async () => {
    const { owner } = await roster(at('2027-11-30T06:00:00Z'));
    expect(attention(owner.token, at('2027-11-30T08:00:00Z')).holidaysToConfirm).toBeNull();
    expect(attention(owner.token, at('2027-12-01T08:00:00Z')).holidaysToConfirm).toBe(2028);
    setting(owner.id, 'workday.holidays', { off: [], confirmed: [2028] });
    expect(attention(owner.token, at('2027-12-02T08:00:00Z')).holidaysToConfirm).toBeNull();
  });
});

describe('timesheet rows and hours report (§3.6)', () => {
  it('shows overtime with status, automatic closes and the holiday; totals by status; a decision after approval asks for a new edition', async () => {
    const { timesheetAction } = await import('../../src/server/shifts/timesheet-service');
    const sheet = (token: string, time: number, body: Record<string, unknown>) => timesheetAction(fixture.settings, identity, token, body, time);
    const { a, b, owner } = await roster();
    mark(a.token, 'start', 0, MONDAY - 30 * minute);
    const asked = request(a.token, END - 10 * minute, END + 2 * hour);
    decide(owner.token, END + 5 * minute, asked, 'changed', { until: END + 30 * minute });
    view(a.token, END + 31 * minute);
    const later = at('2027-01-11T09:00:00Z');
    const week = await sheet(owner.token, later, { action: 'view', kind: 'week', employee: a.id, anchor: '2027-01-04' }) as import('../../src/shifts/timesheet-contract').TimesheetView;
    expect(week.control!.marks.map(row => [row.date, row.kind, row.status, row.ms])).toEqual([
      ['2027-01-04', 'early-start', 'pending', 30 * minute], ['2027-01-04', 'request', 'changed', 30 * minute], ['2027-01-04', 'auto', null, 0], ['2027-01-06', 'holiday', null, 0]]);
    // Planned break 60 minutes by default (owner decision 13.12.2026): 08:00–17:00 is 8 h of planned time.
    expect(week.control).toMatchObject({ plannedMs: 4 * 8 * hour, approvedMs: 30 * minute, rejectedMs: 0, pendingMs: 30 * minute,
      plans: [{ start: 8 * 60, end: 17 * 60, breakMinutes: 60, ms: 8 * hour, days: 4 }] });
    expect(week.control!.pendingCases).toHaveLength(1);
    expect(week.status).toBe('blocked');
    // No F74 shift in the period: the facts carry no control block, so the digest of earlier periods stays what it was.
    const other = await sheet(owner.token, later, { action: 'view', kind: 'week', employee: b.id, anchor: '2027-01-04' }) as import('../../src/shifts/timesheet-contract').TimesheetView;
    expect('control' in other).toBe(false);
    const hours = await sheet(owner.token, later, { action: 'hours', kind: 'week', anchor: '2027-01-04' }) as import('../../src/shifts/control-contract').HoursRow[];
    expect(hours.find(row => row.id === a.id)).toMatchObject({ plannedMs: 32 * hour, workMs: 9 * hour + hour, approvedMs: 30 * minute, pendingMs: 30 * minute });
    // Without an F74 shift in the period there is no plan: the report shows a dash, not zero.
    expect(hours.find(row => row.id === owner.id)).toMatchObject({ plannedMs: null });
    await expect(sheet(a.token, later, { action: 'hours', kind: 'week', anchor: '2027-01-04' })).rejects.toThrow('FORBIDDEN');
    // Unanswered overtime blocks approval like an open shift or a pending correction.
    await expect(sheet(owner.token, later, { action: 'approve', kind: 'week', employee: a.id, anchor: '2027-01-04', version: 0, digest: week.digest })).rejects.toThrow('CONFLICT');
    const [pending] = sql<{ id: string }>("SELECT id FROM overtime_cases WHERE origin='early-start'");
    expect(week.control!.pendingCases[0]!.id).toBe(pending!.id);
    operation(owner.token, { action: 'decide', caseId: pending!.id, decision: 'approved', until: null, comment: null, expectedVersion: 0, commandId: randomUUID() }, later + minute);
    const after = await sheet(owner.token, later + 2 * minute, { action: 'view', kind: 'week', employee: a.id, anchor: '2027-01-04' }) as import('../../src/shifts/timesheet-contract').TimesheetView;
    expect(after.status).toBe('ready');
    expect(after.control).toMatchObject({ approvedMs: hour, pendingMs: 0, pendingCases: [] });
    await sheet(owner.token, later + 2 * minute, { action: 'approve', kind: 'week', employee: a.id, anchor: '2027-01-04', version: 0, digest: after.digest });
    // A later change of the break leaves past days as they were, so the approved week stays approved.
    setting(owner.id, 'workday.planned-break-minutes', 30, 0, later + 3 * minute);
    const changed = await sheet(owner.token, later + 4 * minute, { action: 'view', kind: 'week', employee: a.id, anchor: '2027-01-04' }) as import('../../src/shifts/timesheet-contract').TimesheetView;
    expect(changed.control!.plans).toEqual([{ start: 8 * 60, end: 17 * 60, breakMinutes: 60, ms: 8 * hour, days: 4 }]);
    expect(changed.status).toBe('approved');
    const next = await sheet(owner.token, later + 4 * minute, { action: 'view', kind: 'week', employee: a.id, anchor: '2027-01-11' }) as import('../../src/shifts/timesheet-contract').TimesheetView;
    expect(next.control).toBeUndefined();
  });
});
