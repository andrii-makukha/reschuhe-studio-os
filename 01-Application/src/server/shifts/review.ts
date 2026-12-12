import 'server-only';
import { createHash } from 'node:crypto';
import type { DeputyRight, WeeklyTime } from '@/settings/settings-registry';
import { berlinDate } from '@/shifts/berlin-calendar';
import { arbzgIssues, type ReviewItem, type ReviewKind, type ReviewRow, type ReviewView } from '@/shifts/control-contract';
import { movePeriod } from '@/shifts/timesheet-contract';
import { berlinInstant, dayRule } from '@/shifts/work-calendar';
import { many, one, run, type Sqlite } from '../customer-workspace/customer-repository';
import { fail, keys, uuid, type Input } from '../processing/lot-request';
import { readSetting, STUDIO_ID } from '../settings/settings-store';
import { calendarSettings, deputyRightsOf } from './control';
import { daySummary, dayBounds } from './ledger';
import { calendarPeriod, readPeriod } from './timesheet-ledger';

/**
 * F74 §3.5: the leadership's weekly and monthly review. Each item counts its records; a mark is immutable and keeps a
 * fingerprint of the records it saw, so a later record (a correction backdated into the period) reopens the item.
 */
export const reviewItems: Record<ReviewKind, readonly ReviewItem[]> = { week: ['shifts', 'overtime', 'corrections', 'arbzg', 'timesheets'], month: ['timesheets', 'overtime', 'register', 'weeks'] };
const viewedOnly: readonly ReviewItem[] = ['arbzg', 'register'];
const digest = (records: readonly string[]) => createHash('sha256').update(JSON.stringify([...records].sort())).digest('hex');
const arbzgOf = (db: Sqlite) => ({ break6: readSetting(db, 'arbzg.break-after-6h') as number, break9: readSetting(db, 'arbzg.break-after-9h') as number, dailyHours: readSetting(db, 'arbzg.daily-warning-hours') as number });

function bounds(kind: ReviewKind, start: string) {
  const period = calendarPeriod(kind, start);
  if (period.first !== start) return fail('INVALID_INPUT');
  return { period, from: dayBounds(period.first)[0], until: dayBounds(period.last)[1] };
}
interface Facts { records: string[]; open: number }
function facts(db: Sqlite, kind: ReviewKind, start: string, item: ReviewItem, now: number): Facts {
  const { period, from, until } = bounds(kind, start);
  const people = () => many<{ id: string; name: string }>(db, `SELECT DISTINCT a.id,a.display_name name FROM employee_accounts a JOIN effective_shift_marks m ON m.employee_id=a.id
    WHERE m.at>=? AND m.at<? ORDER BY a.id`, from, until);
  switch (item) {
    case 'shifts': {
      const closed = many<{ key: string }>(db, `SELECT 'auto:'||employee_id||':'||end_version key FROM shift_auto_closures WHERE studio_id=? AND closed_at>=? AND closed_at<?`, STUDIO_ID, from, until);
      const open = many<{ key: string }>(db, `SELECT 'open:'||s.employee_id||':'||s.version key FROM shift_events s WHERE s.kind='start' AND s.occurred_at>=? AND s.occurred_at<?
        AND NOT EXISTS (SELECT 1 FROM shift_events e WHERE e.employee_id=s.employee_id AND e.shift_start=s.version AND e.kind='end')`, from, until);
      return { records: [...closed, ...open].map(row => row.key), open: open.length };
    }
    case 'overtime': {
      const rows = many<{ key: string; pending: number }>(db, `SELECT c.id||':'||coalesce((SELECT decision||':'||version FROM overtime_decisions d WHERE d.studio_id=c.studio_id AND d.case_id=c.id ORDER BY version DESC LIMIT 1),'pending') key,
        NOT EXISTS (SELECT 1 FROM overtime_decisions d WHERE d.studio_id=c.studio_id AND d.case_id=c.id) pending FROM overtime_cases c WHERE c.studio_id=? AND c.from_at>=? AND c.from_at<?`, STUDIO_ID, from, until);
      return { records: rows.map(row => row.key), open: rows.filter(row => row.pending).length };
    }
    case 'corrections': {
      const rows = many<{ key: string }>(db, `SELECT 'c:'||r.id key FROM shift_corrections r WHERE r.reference_date>=? AND r.reference_date<=? AND NOT EXISTS (SELECT 1 FROM shift_correction_decisions d WHERE d.request_id=r.id)
        UNION ALL SELECT 'a:'||r.id FROM shift_amendments r WHERE r.reference_date>=? AND r.reference_date<=? AND NOT EXISTS (SELECT 1 FROM shift_amendment_decisions d WHERE d.request_id=r.id)`,
        period.first, period.last, period.first, period.last);
      return { records: rows.map(row => row.key), open: rows.length };
    }
    case 'arbzg': {
      const thresholds = arbzgOf(db), records: string[] = [];
      for (const person of people()) for (const date of period.dates) {
        if (dayBounds(date)[0] > now) break;
        const day = daySummary(db, person.id, date, now);
        for (const issue of arbzgIssues(day.workMs, day.breakMs, thresholds)) records.push(`${person.id}:${date}:${issue}`);
      }
      return { records, open: 0 };
    }
    case 'timesheets': {
      const sheets = people().map(person => ({ id: person.id, status: readPeriod(db, person, period, now).status }));
      return { records: sheets.map(sheet => `${sheet.id}:${sheet.status}`), open: sheets.filter(sheet => sheet.status !== 'approved').length };
    }
    case 'register': return { records: [`register:${start}`], open: 0 };
    case 'weeks': {
      const mondays = period.dates.filter(date => new Date(date + 'T12:00:00Z').getUTCDay() === 1);
      const records = mondays.map(monday => `${monday}:${closedNow(db, 'week', monday, now) ? 'closed' : 'open'}`);
      return { records, open: records.filter(record => record.endsWith(':open')).length };
    }
  }
}

interface MarkRow { item: ReviewItem; version: number; state: 'checked' | 'viewed'; fingerprint: string; records_seen: number; name: string; marked_as: 'manager' | 'deputy'; marked_at: number }
const marksOf = (db: Sqlite, kind: ReviewKind, start: string) => many<MarkRow>(db, `SELECT m.item,m.version,m.state,m.fingerprint,m.records_seen,a.display_name name,m.marked_as,m.marked_at
  FROM review_marks m JOIN employee_accounts a ON a.id=m.marked_by WHERE m.studio_id=? AND m.period_kind=? AND m.period_start=? ORDER BY m.marked_at,m.item,m.version`, STUDIO_ID, kind, start);
function closedNow(db: Sqlite, kind: ReviewKind, start: string, now: number) {
  const closure = one<{ marks: string }>(db, 'SELECT marks FROM review_closures WHERE studio_id=? AND period_kind=? AND period_start=? ORDER BY version DESC LIMIT 1', STUDIO_ID, kind, start);
  if (!closure) return false;
  const latest = latestMarks(db, kind, start), based = JSON.parse(closure.marks) as Record<string, number>;
  return reviewItems[kind].every(item => latest.get(item)?.version === based[item] && latest.get(item)!.fingerprint === digest(facts(db, kind, start, item, now).records));
}
function latestMarks(db: Sqlite, kind: ReviewKind, start: string) {
  const latest = new Map<ReviewItem, MarkRow>();
  for (const mark of marksOf(db, kind, start)) if ((latest.get(mark.item)?.version ?? 0) < mark.version) latest.set(mark.item, mark);
  return latest;
}

export function readReview(db: Sqlite, kind: ReviewKind, start: string, now: number): ReviewView {
  const { period } = bounds(kind, start), latest = latestMarks(db, kind, start);
  const items: ReviewRow[] = reviewItems[kind].map(item => {
    const current = facts(db, kind, start, item, now), mark = latest.get(item), fingerprint = digest(current.records);
    const state = !mark ? 'open' : mark.fingerprint === fingerprint ? mark.state : 'reopened';
    return { item, records: current.records.length, open: current.open, state, version: mark?.version ?? 0, viewedOnly: viewedOnly.includes(item),
      mark: mark ? { by: mark.name, as: mark.marked_as, at: mark.marked_at, records: mark.records_seen } : null };
  });
  const closures = many<{ version: number; name: string; closed_as: 'manager' | 'deputy'; closed_at: number }>(db, `SELECT c.version,a.display_name name,c.closed_as,c.closed_at FROM review_closures c
    JOIN employee_accounts a ON a.id=c.closed_by WHERE c.studio_id=? AND c.period_kind=? AND c.period_start=? ORDER BY c.version DESC`, STUDIO_ID, kind, start);
  const marks = marksOf(db, kind, start).reverse().map(mark => ({ item: mark.item, version: mark.version, state: mark.state, by: mark.name, as: mark.marked_as, at: mark.marked_at, records: mark.records_seen }));
  return { kind, start, end: period.last, items, closed: closedNow(db, kind, start, now), closable: items.every(item => item.state === 'checked' || item.state === 'viewed'),
    closures: closures.map(row => ({ version: row.version, by: row.name, as: row.closed_as, at: row.closed_at })), marks, closureVersion: closures[0]?.version ?? 0 };
}

const addDays = (date: string, days: number) => new Date(Date.parse(date + 'T12:00:00Z') + days * 86_400_000).toISOString().slice(0, 10);
/** The period whose review is due now: the previous week from the weekly time, the previous month from the first working day. */
export function duePeriod(db: Sqlite, kind: ReviewKind, now: number): string {
  const today = berlinDate(now);
  if (kind === 'week') {
    const at = readSetting(db, 'review.weekly-at') as WeeklyTime, monday = calendarPeriod('week', today).first;
    return movePeriod(monday, 'week', now >= berlinInstant(addDays(monday, at.day - 1), at.time) ? -1 : -2);
  }
  const first = calendarPeriod('month', today).first, calendar = calendarSettings(db);
  let working = first;
  for (let step = 0; step < 10 && dayRule(working, calendar).kind !== 'workday'; step++) working = addDays(working, 1);
  return movePeriod(first, 'month', now >= berlinInstant(working, readSetting(db, 'review.monthly-at') as number) ? -1 : -2);
}
/** One row per review that is due and not closed; it stays (once a day) until the review is closed. */
export function reviewAttention(db: Sqlite, now: number, rights: readonly DeputyRight[] | null) {
  return (['week', 'month'] as const).filter(kind => !rights || rights.includes(kind === 'week' ? 'weekly-review' : 'monthly-review'))
    .map(kind => ({ kind, start: duePeriod(db, kind, now) }))
    .filter(review => !closedNow(db, review.kind, review.start, now))
    .map(review => ({ ...review, open: readReview(db, review.kind, review.start, now).items.filter(item => item.state !== 'checked' && item.state !== 'viewed').length }));
}

function reviewRole(db: Sqlite, actor: string, manager: boolean, kind: ReviewKind): 'manager' | 'deputy' {
  if (manager) return 'manager';
  return deputyRightsOf(db, actor).includes(kind === 'week' ? 'weekly-review' : 'monthly-review') ? 'deputy' : fail('FORBIDDEN');
}
const kindOf = (value: unknown): ReviewKind => value === 'week' || value === 'month' ? value : fail('INVALID_INPUT');
export function reviewAction(db: Sqlite, actor: string, manager: boolean, input: Input, now: number): ReviewView {
  const kind = kindOf(input.kind), start = typeof input.start === 'string' ? input.start : fail('INVALID_INPUT');
  const role = reviewRole(db, actor, manager, kind);
  if (start > berlinDate(now)) return fail('INVALID_INPUT');
  if (input.action === 'review') { keys(input, ['action', 'kind', 'start']); return readReview(db, kind, start, now); }
  const { expectedVersion, commandId } = input;
  if (typeof commandId !== 'string' || !uuid.test(commandId) || typeof expectedVersion !== 'number' || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) return fail('INVALID_INPUT');
  if (input.action === 'review-mark') {
    keys(input, ['action', 'kind', 'start', 'item', 'expectedVersion', 'commandId']);
    const item = input.item as ReviewItem;
    if (!reviewItems[kind].includes(item)) return fail('INVALID_INPUT');
    const prior = one<{ item: string; version: number; marked_by: string }>(db, 'SELECT item,version,marked_by FROM review_marks WHERE command_id=?', commandId);
    if (prior) return prior.item === item && prior.version === expectedVersion + 1 && prior.marked_by === actor ? readReview(db, kind, start, now) : fail('CONFLICT');
    const current = facts(db, kind, start, item, now);
    // Only an item without open records can be checked; ArbZG and the register are marked "viewed".
    if (!viewedOnly.includes(item) && current.open > 0) return fail('CONFLICT');
    run(db, `INSERT INTO review_marks(studio_id,period_kind,period_start,item,version,state,records_seen,fingerprint,marked_by,marked_as,marked_at,command_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
      STUDIO_ID, kind, start, item, expectedVersion + 1, viewedOnly.includes(item) ? 'viewed' : 'checked', current.records.length, digest(current.records), actor, role, now, commandId);
    return readReview(db, kind, start, now);
  }
  if (input.action === 'review-close') {
    keys(input, ['action', 'kind', 'start', 'expectedVersion', 'commandId']);
    const prior = one<{ version: number; closed_by: string; period_start: string }>(db, 'SELECT version,closed_by,period_start FROM review_closures WHERE command_id=?', commandId);
    if (prior) return prior.version === expectedVersion + 1 && prior.closed_by === actor && prior.period_start === start ? readReview(db, kind, start, now) : fail('CONFLICT');
    const view = readReview(db, kind, start, now);
    if (!view.closable || view.closureVersion !== expectedVersion) return fail('CONFLICT');
    const marks = Object.fromEntries(view.items.map(item => [item.item, item.version]));
    run(db, 'INSERT INTO review_closures(studio_id,period_kind,period_start,version,closed_by,closed_as,closed_at,marks,command_id) VALUES(?,?,?,?,?,?,?,?,?)',
      STUDIO_ID, kind, start, expectedVersion + 1, actor, role, now, JSON.stringify(marks), commandId);
    return readReview(db, kind, start, now);
  }
  return fail('INVALID_INPUT');
}
