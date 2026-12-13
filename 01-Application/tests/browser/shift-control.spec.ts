import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { german as de } from '../../src/localization/dictionaries/german';
import { russian as ru } from '../../src/localization/dictionaries/russian';
import { timesheetText } from '../../src/shifts/timesheet-text';
import { berlinDate } from '../../src/shifts/berlin-calendar';
import { berlinInstant, dayRule, defaultWeekHours, type CalendarSettings } from '../../src/shifts/work-calendar';
import type { ShiftControlView } from '../../src/shifts/control-contract';
import { accessOrigin, sessionState, signIn } from '../support/access-browser';
import { act, readQueue } from '../support/pickup-browser';
import { agree, data, price, registered, service, tax } from '../support/pricing-browser';
import { clock, today } from '../support/shift-browser';

// F74 (owner approval 11.12.2026), plan §7: the warning before the automatic close with and without sound, the close at
// the planned end with a running service timer, an early start approved by the leadership, a Saturday shift, a rejected
// request, two employees on one Mac and the weekly review. Owner decisions 13.12.2026 add the timesheet blocked by unanswered
// overtime, the planned break, the deputy's decisions and Russian screenshots. The server clock is the isolated dataset's test clock.
test.describe.configure({ mode: 'serial' });
const shot = (name: string, project: string) => `../05-Test-Reports/s11-f74-shift-control/${name}-${project}${process.env.RS_BROWSER_RUN ? `-${process.env.RS_BROWSER_RUN}` : ''}.png`;
const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ''));
const calendar: CalendarSettings = { hours: defaultWeekHours, holidays: { off: [], confirmed: [] }, closedDays: [] };
const addDays = (date: string, days: number) => new Date(Date.parse(date + 'T12:00:00Z') + days * 86_400_000).toISOString().slice(0, 10);
const workday = (date: string) => dayRule(date, calendar).kind === 'workday';
/** A Monday at least a week ahead whose Monday–Wednesday and the following Monday and Tuesday are workdays (no holiday in between). */
function week() {
  let day = addDays(berlinDate(Date.now()), 7);
  while (new Date(Date.parse(day + 'T12:00:00Z')).getUTCDay() !== 1 || ![0, 1, 2, 7, 8].every(n => workday(addDays(day, n)))) day = addDays(day, 1);
  return { monday: day, tuesday: addDays(day, 1), wednesday: addDays(day, 2), saturday: addDays(day, 5), next: addDays(day, 7), nextTuesday: addDays(day, 8) };
}
const days = week();
const pages: Record<string, Page> = {};
type Person = 'processing' | 'processing2' | 'management' | 'owner';

/** Moves the server and every open page to a Berlin wall-clock time; signs in again whoever the jump locked out. */
async function at(date: string, time: string) {
  const [hours, minutes, seconds = 0] = time.split(':').map(Number), instant = berlinInstant(date, hours! * 60 + minutes!) + seconds * 1000;
  const file = path.join(process.env.RS_DATA_ROOT!, 'workday-time');
  await writeFile(file + '.next', String(instant), { mode: 0o600 }); await rename(file + '.next', file);
  for (const [person, page] of Object.entries(pages)) {
    await page.clock.setFixedTime(instant);
    if (!(await sessionState(page.request)).session) await signIn(page, person, { navigate: false, resetLocale: false });
  }
  return instant;
}
async function open(browser: Browser, person: Person) {
  const page = await (await browser.newContext({ baseURL: accessOrigin })).newPage();
  // Count tones instead of playing them: Web Audio is replaced by a recorder before the page's own scripts run.
  await page.addInitScript(() => {
    const record = window as unknown as { tones: number };
    record.tones = 0;
    class Recorder { currentTime = 0; destination = {}; createGain() { return { gain: { value: 0 }, connect() {} }; }
      createOscillator() { return { frequency: { value: 0 }, connect() {}, start() { record.tones++; }, stop() {} }; } close() { return Promise.resolve(); } }
    (window as unknown as { AudioContext: unknown }).AudioContext = Recorder;
  });
  pages[person] = page;
  return page;
}
const tones = (page: Page) => page.evaluate(() => (window as unknown as { tones: number }).tones);
const bar = (page: Page) => page.getByTestId('shift-control-bar');
const control = async (page: Page) => (await data<{ control: ShiftControlView; state: string }>(await clock(page, { action: 'control' })));
async function accessible(page: Page) {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(result.violations.map(v => v.id + ' ' + v.nodes.map(n => n.target.join(' ')).join(', '))).toEqual([]);
}
async function settings(page: Page, body: Record<string, unknown>) {
  const state = await sessionState(page.request);
  return page.request.post(accessOrigin + '/api/settings', { headers: { Origin: accessOrigin, 'X-CSRF-Token': state.session!.csrfToken }, data: body });
}
/** The employee's own language, kept on the server; the page follows it. */
async function language(page: Page, locale: 'de' | 'ru') {
  await page.getByRole('button', { name: locale === 'ru' ? de.russianLanguage : de.germanLanguage, exact: true }).first().click();
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
}
const start = async (page: Page) => data(await clock(page, { action: 'start', expectedVersion: (await today(page)).version, commandId: randomUUID() }));
const decide = (page: Page, caseId: string, comment: string | null = null) =>
  clock(page, { action: 'decide', caseId, decision: 'approved', until: null, comment, expectedVersion: 0, commandId: randomUUID() });
async function setting(page: Page, key: string, value: unknown) {
  const current = (await data<{ key: string; version: number }[]>(await settings(page, { action: 'view' }))).find(view => view.key === key)!;
  await data(await settings(page, { action: 'change', key, value, expectedVersion: current.version, commandId: randomUUID() }));
}

test.beforeAll(async ({ browser }) => {
  for (const person of ['processing', 'processing2', 'management', 'owner'] as const) await open(browser, person);
  await at(days.monday, '07:30');
  for (const person of Object.keys(pages)) await signIn(pages[person]!, person, { navigate: false });
});
test.afterAll(async () => { for (const page of Object.values(pages)) await page.context().close(); });

test('Monday: "shift not started", the 16:55 warning with sound, the 17:00 close pausing the service timer, the tile flag', async ({ browser }, info) => {
  test.setTimeout(240_000);
  const worker = pages.processing!, colleague = pages.processing2!, manager = pages.management!;
  // A synthetic order whose service the worker runs until the close.
  const cleaning = (await service(manager, { nameDe: 'TEST Pflege', nameRu: 'TEST Уход' })).receipt.entityId;
  const offer = await price(manager, cleaning, (await tax(manager)).receipt.entityId);
  const { intake } = await registered(manager, 'B2C', [{}]);
  await agree(manager, intake, cleaning, offer.entityId);
  const lot = (await readQueue(manager, intake.number!)).lots[0]!;

  await at(days.monday, '08:30');
  await worker.goto('/operations');
  const line = bar(worker).locator('[data-kind="start"]');
  await expect(line).toContainText(de.f74NotStarted);
  await expect(line).toContainText(fill(de.f74PlanToday, { from: '08:00', until: '17:00' }));
  await expect(line).toHaveAttribute('data-late', ''); // 08:30 is past the start + 15 minutes
  await worker.screenshot({ path: shot('not-started-de', info.project.name), animations: 'disabled' });
  await line.getByRole('button', { name: de.shStart, exact: true }).click();
  await expect(bar(worker)).toHaveCount(0);
  expect((await control(worker)).control.plan).toMatchObject({ kind: 'workday' });
  await data(await clock(colleague, { action: 'start', expectedVersion: (await today(colleague)).version, commandId: randomUUID() }));
  await at(days.monday, '09:00');
  await data(await act(worker, { action: 'claim', lotId: lot.id, expectedVersion: lot.version, commandId: randomUUID() }));
  await data(await act(worker, { action: 'start', lotId: lot.id, lineId: lot.services[0]!.lineId, assignmentVersion: lot.version + 1, expectedVersion: 0, commandId: randomUUID() }));

  await at(days.monday, '16:55:10');
  await worker.goto('/shifts');
  const warning = worker.getByRole('dialog', { name: de.f74WarningTitle });
  await expect(warning).toBeVisible();
  await expect(warning.getByTestId('shift-warning-text')).toHaveText(fill(de.f74WarningText, { time: '17:00' }));
  await expect.poll(() => tones(worker)).toBe(2);
  await accessible(worker);
  await worker.screenshot({ path: shot('warning-de', info.project.name), animations: 'disabled' });

  // Two employees on one Mac: before sign-in the colleague's tile says only "shift ending", without a time.
  const mac = await (await browser.newContext({ baseURL: accessOrigin })).newPage();
  await mac.clock.setFixedTime(await at(days.monday, '16:55:20'));
  await mac.goto('/operations');
  const tile = mac.getByTestId('profile-tile').filter({ hasText: 'TEST processing2' });
  await expect(tile.getByTestId('tile-shift-ending')).toHaveText(de.tilesShiftEnding);
  expect(await tile.innerText()).not.toMatch(/\d{1,2}:\d{2}/);
  await expect(mac.getByTestId('profile-tile').filter({ hasText: 'TEST Owner' }).getByTestId('tile-shift-ending')).toHaveCount(0);
  await mac.screenshot({ path: shot('tiles-ending-de', info.project.name), animations: 'disabled' });
  await mac.context().close();

  await warning.getByRole('button', { name: de.f74Later, exact: true }).click();
  await expect(warning).toHaveCount(0);
  await at(days.monday, '17:00:30');
  await worker.goto('/shifts');
  const closure = bar(worker).locator('[data-kind="closure"]');
  await expect(closure).toContainText(fill(de.f74Closed, { time: '17:00' }));
  await expect(closure).toContainText(de.f74ServicePaused.trim());
  await expect(closure.getByRole('link', { name: de.f74ProposeCorrection })).toBeVisible();
  await worker.screenshot({ path: shot('closed-de', info.project.name), animations: 'disabled' });
  const after = await control(worker);
  expect(after.state).toBe('off');
  expect(after.control.lastClosure).toMatchObject({ late: false, pausedServices: 1 });
  expect((await readQueue(manager, intake.number!)).lots[0]!.services[0]).not.toMatchObject({ state: 'active' });
});

test('Tuesday: an early start waits for the leadership, the warning stays silent when the studio turns the sound off', async () => {
  const info = test.info();
  test.setTimeout(180_000);
  const worker = pages.processing!, manager = pages.management!, owner = pages.owner!;
  await at(days.tuesday, '07:20');
  await setting(owner, 'shifts.warning-sound', 'off');
  await data(await clock(worker, { action: 'start', expectedVersion: (await today(worker)).version, commandId: randomUUID() }));
  await at(days.tuesday, '07:40');
  await manager.goto('/operations');
  const attention = manager.getByTestId('shift-attention');
  const item = attention.getByTestId('overtime-case').filter({ hasText: /TEST processing(?!2)/ });
  await expect(item).toHaveAttribute('data-origin', 'early-start');
  await expect(item).toContainText(de.f74OriginEarly);
  await expect(item.getByRole('button', { name: de.f74Change })).toHaveCount(0); // early start: approve or reject only
  await accessible(manager);
  await manager.screenshot({ path: shot('attention-early-de', info.project.name), animations: 'disabled' });
  await item.getByRole('button', { name: de.f74Approve, exact: true }).click();
  const dialog = manager.getByRole('dialog');
  await dialog.getByRole('button', { name: de.f74Approve, exact: true }).click();
  await expect(attention.getByTestId('overtime-case')).toHaveCount(0);
  expect((await control(worker)).control.cases).toEqual([expect.objectContaining({ origin: 'early-start', status: 'approved' })]);

  await at(days.tuesday, '16:56');
  await worker.goto('/shifts');
  await expect(worker.getByRole('dialog', { name: de.f74WarningTitle })).toBeVisible();
  await worker.waitForTimeout(500);
  expect(await tones(worker)).toBe(0);
  await worker.getByRole('dialog').getByRole('button', { name: de.f74CloseNow }).click();
  await expect.poll(async () => (await control(worker)).state).toBe('off');
  await setting(owner, 'shifts.warning-sound', 'on');
});

test('Wednesday: a request until 18:00, rejected at 17:10, closes the shift at the decision', async () => {
  const info = test.info();
  test.setTimeout(180_000);
  const worker = pages.processing!, manager = pages.management!;
  await at(days.wednesday, '08:00');
  await data(await clock(worker, { action: 'start', expectedVersion: (await today(worker)).version, commandId: randomUUID() }));
  await at(days.wednesday, '16:56');
  await worker.goto('/shifts');
  await worker.getByRole('dialog', { name: de.f74WarningTitle }).getByRole('button', { name: de.f74Request }).click();
  const form = worker.getByRole('dialog', { name: de.f74RequestTitle });
  await form.getByLabel(de.f74Until).fill('18:00');
  await form.getByLabel(de.f74ReasonText).fill('TEST Kundentermin');
  await accessible(worker);
  await worker.screenshot({ path: shot('request-de', info.project.name), animations: 'disabled' });
  await form.getByRole('button', { name: de.f74Send }).click();
  await expect(bar(worker).locator('[data-kind="pending"]')).toContainText(fill(de.f74Pending, { time: '18:00' }));

  await at(days.wednesday, '17:10');
  expect((await control(worker)).state).not.toBe('off'); // pending keeps the shift open until the requested end
  await manager.goto('/shifts');
  const item = manager.getByTestId('overtime-case').filter({ hasText: /TEST processing(?!2)/ });
  await item.getByRole('button', { name: de.f74Reject, exact: true }).click();
  const dialog = manager.getByRole('dialog');
  await dialog.getByRole('button', { name: de.f74Reject, exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText(de.f74CommentRequired);
  await dialog.getByLabel(de.f74CommentRequiredLabel).fill('TEST bitte morgen');
  await dialog.getByRole('button', { name: de.f74Reject, exact: true }).click();
  await expect(dialog).toHaveCount(0);

  await worker.goto('/shifts');
  await expect(bar(worker).locator('[data-kind="answer"]')).toContainText(fill(de.f74Rejected, { name: 'TEST management' }));
  await expect(bar(worker).locator('[data-kind="closure"]')).toContainText(fill(de.f74Closed, { time: '17:10' }));
  await worker.screenshot({ path: shot('rejected-de', info.project.name), animations: 'disabled' });
});

test('Saturday: a shift outside working hours offers an overtime request and closes after the safety limit', async () => {
  const info = test.info();
  test.setTimeout(120_000);
  const worker = pages.processing!;
  await at(days.saturday, '10:00');
  await worker.goto('/shifts');
  await expect(bar(worker).locator('[data-kind="start"]')).toHaveCount(0); // no "not started" on a day off
  await data(await clock(worker, { action: 'start', expectedVersion: (await today(worker)).version, commandId: randomUUID() }));
  await worker.reload();
  const line = bar(worker).locator('[data-kind="off"]');
  await expect(line).toContainText(de.f74OffHours);
  await expect(line).toContainText(fill(de.f74ClosesAt, { time: '20:00' }));
  await expect(worker.getByTestId('shift-plan-line')).toContainText(de.f74PlanOff);
  await worker.screenshot({ path: shot('saturday-de', info.project.name), animations: 'disabled' });
  await at(days.saturday, '20:01');
  expect((await control(worker)).control.lastClosure).toMatchObject({ basis: 'off-hours-limit' });
});

test('next Monday: the weekly review row leads to the checklist; marks are kept with author and time', async () => {
  const info = test.info();
  test.setTimeout(180_000);
  const owner = pages.owner!;
  await at(days.next, '09:30');
  await owner.goto('/operations');
  const row = owner.getByTestId('shift-attention').getByTestId('review-row').filter({ hasText: de.f74CheckWeek });
  await expect(row).toBeVisible();
  await row.getByRole('link', { name: de.f74OpenReview }).click();
  const panel = owner.getByTestId('review-panel');
  await expect(panel).toBeVisible();
  await expect(panel.locator('li[data-state]')).toHaveCount(5);
  await expect(panel.getByTestId('review-item-timesheets').getByRole('button', { name: de.f74MarkChecked })).toBeDisabled();
  await panel.getByTestId('review-item-shifts').getByRole('button', { name: de.f74MarkChecked }).click();
  await expect(panel.getByTestId('review-item-shifts')).toHaveAttribute('data-state', 'checked');
  await expect(panel.getByTestId('review-item-shifts')).toContainText('TEST Owner');
  await expect(panel.getByRole('button', { name: de.f74CloseReview })).toBeDisabled();
  await accessible(owner);
  await owner.screenshot({ path: shot('review-de', info.project.name), animations: 'disabled', fullPage: true });
});

test('timesheet: overtime rows, the planned break, approval blocked by unanswered overtime and the hours report (§3.6)', async () => {
  const info = test.info();
  test.setTimeout(180_000);
  const owner = pages.owner!, t = timesheetText.de;
  const select = async () => {
    await owner.goto('/shifts/timesheet');
    await owner.getByLabel(t.anchor).fill(days.monday);
    await owner.getByLabel(t.employee).selectOption({ label: 'TEST processing' });
  };
  await select();
  const control = owner.getByTestId('ts-control');
  await expect(control).toContainText(t.controlTitle);
  await expect(control.getByTestId('ts-plan').first()).toContainText('Plan 08:00–17:00, Pause 60 Min., Sollzeit 8 h');
  await expect(control.locator('li[data-kind="early-start"]')).toContainText(t.status_approved);
  await expect(control.locator('li[data-kind="request"][data-status="rejected"]')).toContainText(t.status_rejected);
  await expect(control.locator('li[data-kind="auto"]').first()).toContainText(t.mark_auto);
  // Saturday's shift outside working hours is still unanswered: the week cannot be approved, the row links to the request.
  const blocker = owner.getByTestId('ts-pending-overtime');
  await expect(blocker).toContainText(t.overtimeWait);
  await expect(owner.getByRole('button', { name: t.approve })).toBeDisabled();
  const hours = owner.getByTestId('ts-hours');
  for (const name of ['TEST processing', 'TEST processing2']) await expect(hours.getByRole('rowheader', { name, exact: true })).toBeVisible();
  // Without a shift under shift control in the period the plan is a dash, not 00:00:00.
  await expect(hours.getByRole('row').filter({ has: owner.getByRole('rowheader', { name: 'TEST Owner', exact: true }) }).getByRole('cell').first()).toHaveText('—');
  await expect(hours).not.toContainText('€');
  await accessible(owner);
  await owner.screenshot({ path: shot('timesheet-de', info.project.name), animations: 'disabled', fullPage: true });

  await blocker.getByRole('link', { name: t.openRequest }).click();
  await expect(owner).toHaveURL(/\/shifts#overtime-/);
  const row = owner.getByTestId('overtime-case').filter({ hasText: /TEST processing(?!2)/ });
  await expect(row).toHaveAttribute('data-origin', 'off-hours');
  await expect(row).toBeFocused();
  await row.getByRole('button', { name: de.f74Approve, exact: true }).click();
  await owner.getByRole('dialog').getByRole('button', { name: de.f74Approve, exact: true }).click();
  await expect(owner.getByTestId('overtime-case')).toHaveCount(0);
  await select();
  await expect(owner.getByTestId('ts-pending-overtime')).toHaveCount(0);
  await expect(owner.getByRole('button', { name: t.approve })).toBeEnabled();
});

test('deputy: decides an escalated case, never their own, and sees "already decided" when the leadership answered first (§12)', async () => {
  const info = test.info();
  test.setTimeout(180_000);
  const deputy = pages.processing2!, worker = pages.processing!, owner = pages.owner!, manager = pages.management!;
  await at(days.nextTuesday, '07:25');
  await setting(owner, 'roles.deputies', [{ employeeId: (await sessionState(deputy.request)).session!.employee.id, rights: ['overtime'] }]);
  await at(days.nextTuesday, '07:30');
  await start(deputy);
  await at(days.nextTuesday, '07:40');
  await start(worker);
  // No manager is on shift: the cases reach the deputy at once.
  await at(days.nextTuesday, '07:45');
  await deputy.goto('/shifts');
  await language(deputy, 'ru');
  const attention = deputy.getByTestId('shift-attention');
  await expect(attention).toContainText(ru.f74AsDeputy);
  const cases = attention.getByTestId('overtime-case');
  await expect(cases).toHaveCount(1); // the colleague's early start; the deputy's own never appears
  await expect(cases).toContainText('TEST processing');
  await expect(cases).not.toContainText('TEST processing2');
  await accessible(deputy);
  await deputy.screenshot({ path: shot('deputy-ru', info.project.name), animations: 'disabled', fullPage: true });
  const own = (await control(deputy)).control.cases[0]!;
  const refused = await decide(deputy, own.id, 'TEST selbst');
  expect(refused.ok()).toBe(false);
  expect(await refused.text()).toContain('FORBIDDEN');

  // The leadership answers while the deputy's dialog is open: the deputy's answer is refused with "already decided".
  await cases.getByRole('button', { name: ru.f74Approve, exact: true }).click();
  const dialog = deputy.getByRole('dialog');
  await data(await decide(owner, (await control(worker)).control.cases[0]!.id));
  await dialog.getByRole('button', { name: ru.f74Approve, exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText(ru.f74AlreadyDecided);
  await deputy.screenshot({ path: shot('deputy-decided-ru', info.project.name), animations: 'disabled' });
  await dialog.getByRole('button', { name: ru.cancel }).first().click();

  // A manager on shift sees a new case first; the deputy only after the escalation time (30 minutes by default).
  await at(days.nextTuesday, '07:50');
  await start(manager);
  await at(days.nextTuesday, '08:00');
  await deputy.goto('/shifts');
  await expect(deputy.getByTestId('shift-attention').getByTestId('overtime-case')).toHaveCount(0);
  await at(days.nextTuesday, '08:21');
  await deputy.goto('/shifts');
  const escalated = deputy.getByTestId('shift-attention').getByTestId('overtime-case');
  await expect(escalated).toContainText('TEST management');
  await escalated.getByRole('button', { name: ru.f74Approve, exact: true }).click();
  await deputy.getByRole('dialog').getByRole('button', { name: ru.f74Approve, exact: true }).click();
  await expect(escalated).toHaveCount(0);
  expect((await control(manager)).control.cases[0]).toMatchObject({ status: 'approved', decision: { as: 'deputy', by: 'TEST processing2' } });
});

test('Russian: the warning, the automatic close, «Внимание» and the timesheet', async () => {
  const info = test.info();
  test.setTimeout(180_000);
  const worker = pages.processing!, owner = pages.owner!, t = timesheetText.ru;
  // T-005: the language is chosen before 16:55. The end-of-shift warning is a modal dialog: once it is open the page
  // behind it takes no clicks, and a language click that came a moment later waited until the test timed out.
  await at(days.nextTuesday, '16:50:00');
  await worker.goto('/shifts');
  await language(worker, 'ru');
  await at(days.nextTuesday, '16:55:10');
  await worker.goto('/shifts');
  const warning = worker.getByRole('dialog', { name: ru.f74WarningTitle });
  await expect(warning).toBeVisible();
  await expect(warning.getByTestId('shift-warning-text')).toHaveText(fill(ru.f74WarningText, { time: '17:00' }));
  await accessible(worker);
  await worker.screenshot({ path: shot('warning-ru', info.project.name), animations: 'disabled' });
  await warning.getByRole('button', { name: ru.f74Later, exact: true }).click();
  await at(days.nextTuesday, '17:00:30');
  await worker.goto('/shifts');
  await expect(bar(worker).locator('[data-kind="closure"]')).toContainText(fill(ru.f74Closed, { time: '17:00' }));
  await worker.screenshot({ path: shot('closed-ru', info.project.name), animations: 'disabled' });

  await owner.goto('/operations');
  await language(owner, 'ru');
  await expect(owner.getByTestId('shift-attention')).toContainText(ru.f74AttentionTitle);
  await accessible(owner);
  await owner.screenshot({ path: shot('attention-ru', info.project.name), animations: 'disabled', fullPage: true });
  await owner.goto('/shifts/timesheet');
  await owner.getByLabel(t.anchor).fill(days.monday);
  await owner.getByLabel(t.employee).selectOption({ label: 'TEST processing' });
  await expect(owner.getByTestId('ts-plan').first()).toContainText('План 08:00–17:00, перерыв 60 мин, плановое время 8 ч');
  await expect(owner.getByTestId('ts-hours')).toContainText(t.hoursTitle);
  await accessible(owner);
  await owner.screenshot({ path: shot('timesheet-ru', info.project.name), animations: 'disabled', fullPage: true });
});
