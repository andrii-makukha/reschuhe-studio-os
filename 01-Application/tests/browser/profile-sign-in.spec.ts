import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page, type Request } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { german as de } from '../../src/localization/dictionaries/german';
import { russian as ru } from '../../src/localization/dictionaries/russian';
import { accessFixture, accessOrigin, secretInput, sessionState, signIn } from '../support/access-browser';
import { customerFixture, matchingCustomers } from '../support/customer-browser';
import { data, post } from '../support/pricing-browser';
import type { OrderDetail, OrderMutationResult } from '../../src/order-workspace/order-contract';
import { fakeMacApp } from '../support/fake-mac-app';
import { dayText } from '../../src/day-summary/text';
import { startTestShift } from '../support/shift-browser';

// F78 (owner approval 10.12.2026): profile tiles, the screen-wide limit, the 5-minute lock with a warning and
// drafts kept for the same employee. One isolated synthetic dataset per browser; tests run in file order.
test.use({ actionTimeout: 10_000, navigationTimeout: 15_000 });
test.describe.configure({ mode: 'serial' });
const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name]));
const names = { owner: 'TEST Owner', admin: 'TEST admin', management: 'TEST management', reception: 'TEST reception', processing: 'TEST processing' } as const;
type Person = keyof typeof names;
const tile = (page: Page, person: Person) => page.getByTestId('profile-tile').filter({ hasText: names[person] });
const shot = (name: string, project: string) => `../05-Test-Reports/s11-f78-profile-sign-in/${name}-${project}${process.env.RS_BROWSER_RUN ? `-${process.env.RS_BROWSER_RUN}` : ''}.png`;

async function tileSignIn(page: Page, person: Person, password = accessFixture(person).password) {
  await expect(page.getByTestId('profile-tiles')).toBeVisible();
  await tile(page, person).click();
  const form = page.getByTestId('tile-password');
  await secretInput(form.getByLabel(fill(de.tilesPassword, { name: names[person] }), { exact: true }), password);
  await form.getByRole('button', { name: fill(de.tilesSignInAs, { name: names[person] }), exact: true }).click();
}
async function signedInAs(page: Page, person: Person) {
  await expect(page.getByTestId('app-shell')).toBeVisible();
  await expect.poll(async () => (await sessionState(page.request)).session?.employee.id).toBe(accessFixture(person).id);
}
async function switchEmployee(page: Page, how: 'button' | 'keys' = 'button') {
  if (how === 'keys') await page.keyboard.press('ControlOrMeta+Shift+L');
  else await page.getByTestId('switch-employee').click();
  await expect(page.getByTestId('profile-tiles')).toBeVisible();
  await expect(page.getByText(de.accessLocked)).toBeVisible();
}
async function settingsCommand(page: Page, body: Record<string, unknown>) {
  const state = await sessionState(page.request);
  const response = await page.request.post(`${accessOrigin}/api/settings`, { headers: { Origin: accessOrigin, 'X-CSRF-Token': state.session!.csrfToken }, data: body });
  expect(response.status()).toBe(200);
  return (await response.json()).data as { version: number };
}
async function idleMinutes(browser: Browser, value: number | null) {
  const context = await browser.newContext(), page = await context.newPage();
  try {
    await signIn(page, 'owner', { navigate: false });
    const views = await settingsCommand(page, { action: 'view' }) as unknown as { key: string; version: number }[];
    const current = views.find(view => view.key === 'security.idle-minutes')!;
    await settingsCommand(page, { action: 'change', key: 'security.idle-minutes', value, expectedVersion: current.version, commandId: randomUUID() });
  } finally { await context.close(); }
}
/**
 * Holds the next browser request to `path` until released; then sends it to the server as it stands (the context's
 * cookies at that moment, the request's own headers) and reports the server's status, or "not-sent".
 */
async function holdNext(page: Page, path: string) {
  let open!: () => void, reached!: (body: Record<string, unknown>) => void, settle!: (status: number | 'not-sent') => void;
  const gate = new Promise<void>(resolve => { open = resolve; });
  const intercepted = new Promise<Record<string, unknown>>(resolve => { reached = resolve; });
  const outcome = new Promise<number | 'not-sent'>(resolve => { settle = resolve; });
  await page.route(`**${path}`, async route => {
    reached(route.request().postDataJSON() as Record<string, unknown>);
    await gate;
    try { const response = await route.fetch(); settle(response.status()); await route.fulfill({ response }).catch(() => undefined); }
    catch { settle('not-sent'); }
  }, { times: 1 });
  return { intercepted, release: () => { open(); return outcome; } };
}
const refused = (status: number | 'not-sent') => { console.log(`held request after the switch: ${status}`); return status === 'not-sent' || status === 401 || status === 403; };

async function accessible(page: Page) {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(result.violations.map(v => v.id + ' ' + v.nodes.map(n => n.target.join(' ')).join(', '))).toEqual([]);
}

test('before sign-in the tiles show only names and "on shift"; the login form is a small link away', async ({ page }, info) => {
  await signIn(page, 'reception'); await startTestShift(page);
  await page.goto('/operations'); await page.getByRole('button', { name: de.accessSignOut, exact: true }).click();
  await expect(page.getByRole('heading', { name: de.tilesTitle, exact: true })).toBeVisible();
  const tiles = page.getByTestId('profile-tile');
  await expect(tiles).toHaveCount(5);
  for (const text of await tiles.allInnerTexts()) {
    expect(text).not.toMatch(/test-|Admin|Management|Reception|Processing|\d{1,2}:\d{2}/);
  }
  await expect(tile(page, 'reception')).toContainText(de.tilesOnShift);
  await expect(tile(page, 'processing')).not.toContainText(de.tilesOnShift);
  await expect(page.getByTestId('tile-password')).toHaveCount(0);
  await accessible(page);
  await page.screenshot({ path: shot('tiles-de', info.project.name), animations: 'disabled' });
  // The login form stays one small link away, and returns to the tiles.
  await page.getByRole('button', { name: de.tilesUseLogin, exact: true }).click();
  await expect(page.getByRole('heading', { name: de.accessLoginTitle, exact: true })).toBeVisible();
  await page.getByRole('button', { name: de.tilesUseTiles, exact: true }).click();
  await expect(page.getByTestId('profile-tiles')).toBeVisible();
  // Russian, and 200 % text: the tiles keep the names readable and nothing leaves the screen sideways.
  await page.getByRole('button', { name: de.russianLanguage, exact: true }).click();
  await expect(page.getByRole('heading', { name: ru.tilesTitle, exact: true })).toBeVisible();
  await expect(tile(page, 'reception')).toContainText(ru.tilesOnShift);
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await page.screenshot({ path: shot('tiles-ru-200', info.project.name), fullPage: true, animations: 'disabled' });
  await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
  await page.getByRole('button', { name: ru.germanLanguage, exact: true }).click();
});

test('switching the person is quick, keeps every shift open and records actions under the person signed in', async ({ page }) => {
  await page.goto('/login');
  await tileSignIn(page, 'processing'); await signedInAs(page, 'processing');
  await startTestShift(page);
  await switchEmployee(page);
  // T-001: the next person signs in straight away; the lock's logout does not clear the new session.
  await tileSignIn(page, 'admin'); await signedInAs(page, 'admin');
  await startTestShift(page);
  await switchEmployee(page, 'keys');
  for (const person of ['reception', 'processing', 'admin'] as const) await expect(tile(page, person)).toContainText(de.tilesOnShift);
  await tileSignIn(page, 'processing'); await signedInAs(page, 'processing');
  await page.waitForTimeout(500);
  await signedInAs(page, 'processing');
  // A wrong password on a tile gets the general answer and keeps the tiles.
  await switchEmployee(page);
  await tileSignIn(page, 'reception', 'not the password');
  await expect(page.getByTestId('tile-password').getByRole('alert')).toHaveText(de.accessInvalidCredentials);
});

test('a lock keeps the unsaved order input for the same employee only', async ({ page }, info) => {
  const customerName = `TEST F78 Kunde ${randomUUID().slice(0, 6)}`;
  await signIn(page, 'reception', { navigate: false });
  const customer = await customerFixture(page, 'B2C', customerName);
  await page.goto(`/customers/${customer.accountId}`);
  await page.getByTestId('order-create').click();
  await expect(page.getByTestId('order-record')).toBeVisible();
  const orderPath = new URL(page.url()).pathname;
  await page.getByTestId('order-item-add').click();
  await expect(page.getByTestId('order-editor')).toBeVisible();
  await page.getByTestId('shoe-manual').locator('summary').click();
  await page.getByTestId('order-field-category').fill('TEST Halbschuh');
  await page.getByTestId('order-field-description').fill('TEST Absatz erneuern');
  await switchEmployee(page);
  // Another person: no draft, on any page.
  await tileSignIn(page, 'owner'); await signedInAs(page, 'owner');
  await expect(page.getByText(de.draftRestored)).toHaveCount(0);
  await page.goto(orderPath);
  await expect(page.getByTestId('order-record')).toBeVisible();
  await expect(page.getByTestId('order-editor')).toHaveCount(0);
  await switchEmployee(page);
  // The same person again: back on the order with the input in place.
  await tileSignIn(page, 'reception'); await signedInAs(page, 'reception');
  await expect(page).toHaveURL(new RegExp(`${orderPath}$`));
  await expect(page.getByText(de.draftRestored)).toBeVisible();
  await expect(page.getByTestId('order-field-category')).toHaveValue('TEST Halbschuh');
  await expect(page.getByTestId('order-field-description')).toHaveValue('TEST Absatz erneuern');
  await page.screenshot({ path: shot('draft-restored', info.project.name), animations: 'disabled' });
});

test('30 seconds before the lock a warning counts down; "Continue" keeps working; the lock keeps the new customer form', async ({ page, browser }, info) => {
  test.setTimeout(240_000);
  await idleMinutes(browser, 1);
  try {
    await page.goto('/login');
    await tileSignIn(page, 'reception'); await signedInAs(page, 'reception');
    await page.goto('/customers');
    await page.getByTestId('customer-create').click();
    await page.getByTestId('customer-field-displayName').fill('TEST Wartende Kundin');
    const before = (await sessionState(page.request)).session!.idleExpiresAt;
    const warning = page.getByTestId('idle-warning');
    await expect(warning).toBeVisible({ timeout: 45_000 });
    await expect(page.getByRole('dialog')).toContainText(de.idleWarningText);
    await expect(page.getByRole('button', { name: de.idleContinue, exact: true })).toBeFocused();
    await accessible(page);
    await page.screenshot({ path: shot('idle-warning', info.project.name), animations: 'disabled' });
    await page.getByRole('button', { name: de.idleContinue, exact: true }).click();
    await expect(warning).toBeHidden();
    await expect.poll(async () => (await sessionState(page.request)).session?.idleExpiresAt ?? 0).toBeGreaterThan(before);
    await expect(page.getByTestId('customer-field-displayName')).toHaveValue('TEST Wartende Kundin');
    // No answer to the next warning: the screen locks and the shift (if any) stays as it was.
    await expect(page.getByTestId('profile-tiles')).toBeVisible({ timeout: 90_000 });
    await expect(page.getByText(de.accessLocked)).toBeVisible();
    await tileSignIn(page, 'reception'); await signedInAs(page, 'reception');
    await expect(page.getByText(de.draftRestored)).toBeVisible();
    await expect(page.getByTestId('customer-field-displayName')).toHaveValue('TEST Wartende Kundin');
  } finally { await idleMinutes(browser, null); }
});

test('"switch person" keeps Touch ID on this Mac; "sign out" forgets it here and on the server', async ({ browser }) => {
  const context = await browser.newContext({ baseURL: accessOrigin }), page = await context.newPage();
  try {
    const mac = await fakeMacApp(page);
    await page.goto('/login');
    await tile(page, 'owner').click();
    const form = page.getByTestId('tile-password');
    await form.getByLabel(de.accessRememberMac, { exact: true }).check();
    await secretInput(form.getByLabel(fill(de.tilesPassword, { name: names.owner }), { exact: true }), accessFixture('owner').password);
    await form.getByRole('button', { name: fill(de.tilesSignInAs, { name: names.owner }), exact: true }).click();
    await signedInAs(page, 'owner');
    await expect.poll(() => mac.items.size).toBe(1);
    // Switching keeps the remembered sign-in: the tile offers Touch ID and the server accepts it.
    await switchEmployee(page);
    await tile(page, 'owner').click();
    await page.getByTestId('tile-password').getByRole('button', { name: de.tilesTouchId, exact: true }).click();
    await signedInAs(page, 'owner');
    expect(mac.items.size).toBe(1);
    const latest = [...mac.items.values()][0]!.token;
    // An explicit sign-out forgets it on this Mac and ends it on the server.
    await page.getByRole('button', { name: de.accessSignOut, exact: true }).click();
    await expect(page.getByTestId('profile-tiles')).toBeVisible();
    await expect.poll(() => mac.items.size).toBe(0);
    await tile(page, 'owner').click();
    await expect(page.getByTestId('tile-password').getByRole('button', { name: de.tilesTouchId, exact: true })).toHaveCount(0);
    const state = await sessionState(page.request);
    const replay = await page.request.post(`${accessOrigin}/api/staff-access/resume-remembered`, { headers: { Origin: accessOrigin, 'X-CSRF-Token': state.loginCsrfToken }, data: { deviceToken: latest } });
    expect(replay.status()).not.toBe(200);
    expect((await sessionState(page.request)).session).toBeNull();
  } finally { await context.close(); }
});

test('a request sent before the switch and arriving after it is refused and nothing is recorded for the next person', async ({ page, playwright }) => {
  await page.goto('/login');
  await tileSignIn(page, 'reception'); await signedInAs(page, 'reception');
  // What reception's tab sends just before the switch: its cookie and its CSRF token.
  const cookieA = (await page.context().cookies(accessOrigin)).map(cookie => `${cookie.name}=${cookie.value}`).join('; ');
  const csrfA = (await sessionState(page.request)).session!.csrfToken;
  await switchEmployee(page);
  await tileSignIn(page, 'owner'); await signedInAs(page, 'owner');
  const name = `TEST F78 spät ${randomUUID().slice(0, 6)}`;
  const body = () => ({ commandId: randomUUID(), displayName: name });
  // 1) It arrives with reception's own (ended) session.
  const late = await playwright.request.newContext({ baseURL: accessOrigin });
  try {
    const withOldSession = await late.post('/api/customer-workspace/create-private', { headers: { Origin: accessOrigin, Cookie: cookieA, 'X-CSRF-Token': csrfA }, data: body() });
    expect(withOldSession.status()).toBe(401);
  } finally { await late.dispose(); }
  // 2) The browser attaches the new person's cookie to the old request: the old CSRF token does not fit it.
  const withNewCookie = await page.request.post(`${accessOrigin}/api/customer-workspace/create-private`, { headers: { Origin: accessOrigin, 'X-CSRF-Token': csrfA }, data: body() });
  expect([401, 403]).toContain(withNewCookie.status());
  // Nothing was written, neither for reception nor for the owner who is signed in now.
  expect((await matchingCustomers(page, 'B2C', name)).items).toEqual([]);
  await signedInAs(page, 'owner');
});

test('a customer save held in the network while A switches to B is refused and records nothing for A or B', async ({ page }) => {
  await page.goto('/login');
  await tileSignIn(page, 'reception'); await signedInAs(page, 'reception');
  const name = `TEST F78 gehalten ${randomUUID().slice(0, 6)}`;
  const held = await holdNext(page, '/api/customer-workspace/create-private');
  await page.goto('/customers');
  await page.getByTestId('customer-create').click();
  await page.getByTestId('customer-field-displayName').fill(name);
  await page.getByTestId('customer-save').click();
  expect((await held.intercepted).displayName).toBe(name);
  await switchEmployee(page);
  await tileSignIn(page, 'owner'); await signedInAs(page, 'owner');
  expect(refused(await held.release())).toBe(true);
  expect((await matchingCustomers(page, 'B2C', name)).items).toEqual([]);
  await signedInAs(page, 'owner');
});

test('an order command held in the network while A switches to B is refused and the order stays unchanged', async ({ page }) => {
  await signIn(page, 'reception', { navigate: false });
  const customer = await customerFixture(page, 'B2C', `TEST F78 Auftrag ${randomUUID().slice(0, 6)}`);
  const order = await data<OrderMutationResult>(await post(page, 'order-workspace', 'create-draft', { commandId: randomUUID(), accountId: customer.accountId, kind: 'B2C' }), 201);
  await page.goto(`/orders/${order.orderId}`);
  await expect(page.getByTestId('order-record')).toBeVisible();
  const held = await holdNext(page, '/api/order-workspace/add-item');
  await page.getByTestId('order-item-add').click();
  await page.getByTestId('shoe-manual').locator('summary').click();
  await page.getByTestId('order-field-category').fill('TEST Stiefel');
  await page.getByTestId('order-field-description').fill('TEST gehaltene Position');
  await page.getByTestId('order-item-save').click();
  expect((await held.intercepted).id).toBe(order.orderId);
  await switchEmployee(page);
  await tileSignIn(page, 'owner'); await signedInAs(page, 'owner');
  expect(refused(await held.release())).toBe(true);
  const after = await data<OrderDetail>(await post(page, 'order-workspace', 'get-order', { id: order.orderId }));
  expect(after.items).toEqual([]);
  expect(after.version).toBe(order.version);
});

test('after a lost answer the same command is not repeated for the next person and records once, for A', async ({ page, playwright }) => {
  await page.goto('/login');
  await tileSignIn(page, 'reception'); await signedInAs(page, 'reception');
  const name = `TEST F78 Verbindung ${randomUUID().slice(0, 6)}`;
  const sent: Request[] = [];
  page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/api/customer-workspace/create-private')) sent.push(request); });
  // The command reaches the server, but its answer is lost: the form keeps the same commandId for a retry.
  let original: Record<string, unknown> | null = null;
  await page.route('**/api/customer-workspace/create-private', async route => {
    original = route.request().postDataJSON() as Record<string, unknown>;
    await route.fetch();
    await route.abort('internetdisconnected');
  }, { times: 1 });
  await page.goto('/customers');
  await page.getByTestId('customer-create').click();
  await page.getByTestId('customer-field-displayName').fill(name);
  await page.getByTestId('customer-save').click();
  await expect(page.getByTestId('customer-retry-command')).toBeVisible();
  expect(sent).toHaveLength(1);
  const cookieA = (await page.context().cookies(accessOrigin)).map(cookie => `${cookie.name}=${cookie.value}`).join('; ');
  const csrfA = (await sessionState(page.request)).session!.csrfToken;
  // A leaves before retrying; B signs in. Nothing sends A's command again, in B's name or any other.
  await switchEmployee(page);
  await expect(page.getByTestId('customer-retry-command')).toHaveCount(0);
  await tileSignIn(page, 'owner'); await signedInAs(page, 'owner');
  await page.goto('/customers');
  await expect(page.getByTestId('app-shell')).toBeVisible();
  expect(sent).toHaveLength(1);
  // A replay of the very same command (same commandId) after the switch is refused, with A's or B's cookie.
  const replayWithB = await page.request.post(`${accessOrigin}/api/customer-workspace/create-private`, { headers: { Origin: accessOrigin, 'X-CSRF-Token': csrfA }, data: original! });
  expect([401, 403]).toContain(replayWithB.status());
  const late = await playwright.request.newContext({ baseURL: accessOrigin });
  try {
    const replayWithA = await late.post('/api/customer-workspace/create-private', { headers: { Origin: accessOrigin, Cookie: cookieA, 'X-CSRF-Token': csrfA }, data: original! });
    expect(replayWithA.status()).toBe(401);
  } finally { await late.dispose(); }
  // The one record is A's: created once, by reception, before the switch.
  const found = (await matchingCustomers(page, 'B2C', name)).items;
  expect(found).toHaveLength(1);
  const stored = await post(page, 'customer-workspace', 'get', { kind: 'B2C', id: found[0]!.id });
  expect((await data<{ createdBy: string }>(stored)).createdBy).toBe(accessFixture('reception').id);
});

test('a lock in one tab locks the other tab of the same browser and keeps that tab\'s input', async ({ page, context }) => {
  await page.goto('/login');
  await tileSignIn(page, 'reception'); await signedInAs(page, 'reception');
  const second = await context.newPage();
  try {
    await second.goto('/customers');
    await expect(second.getByTestId('app-shell')).toBeVisible();
    await second.getByTestId('customer-create').click();
    await second.getByTestId('customer-field-displayName').fill('TEST Zweiter Tab');
    // The lock starts in the first tab, which has no input of its own.
    await page.bringToFront();
    await switchEmployee(page);
    await expect(second.getByTestId('profile-tiles')).toBeVisible();
    await expect(second.getByTestId('app-shell')).toHaveCount(0);
    await expect(second.getByTestId('customer-field-displayName')).toHaveCount(0);
    // The same person signs in again: the second tab's input comes back on its page.
    await tileSignIn(page, 'reception'); await signedInAs(page, 'reception');
    await expect(page.getByText(de.draftRestored)).toBeVisible();
    await expect(page).toHaveURL(/\/customers$/);
    await expect(page.getByTestId('customer-field-displayName')).toHaveValue('TEST Zweiter Tab');
    // The other tab follows the new session of the same browser.
    await expect(second.getByTestId('app-shell')).toBeVisible();
  } finally { await second.close(); }
});

test('wrong passwords spread over several tiles pause the screen and show up under "Attention"', async ({ page, browser }, info) => {
  // The leadership keeps an earlier session in another window; password sign-in is paused for everyone.
  const leadership = await browser.newContext(), manager = await leadership.newPage();
  try {
    await signIn(manager, 'owner');
    await page.goto('/login');
    // Three tries each on four profiles: under the per-account limit (8) every time, over the screen limit (10) together.
    let tries = 0;
    for (const person of ['reception', 'processing', 'admin', 'management'] as const) for (let i = 0; i < 3 && tries < 10; i++, tries++) {
      await tileSignIn(page, person, `TEST guess ${i}`);
      await expect(page.getByTestId('tile-password').getByRole('alert')).toBeVisible();
    }
    await tileSignIn(page, 'processing');
    await expect(page.getByTestId('tile-password').getByRole('alert')).toHaveText(de.accessRateLimited);
    await page.getByRole('button', { name: de.tilesUseLogin, exact: true }).click();
    await page.getByLabel(de.accessLogin, { exact: true }).fill(accessFixture('owner').login);
    await secretInput(page.getByLabel(de.accessPassword, { exact: true }), accessFixture('owner').password);
    await page.getByRole('button', { name: de.accessSignIn, exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: de.accessRateLimited })).toBeVisible();
    await manager.goto('/operations');
    const pauses = manager.getByTestId('sign-in-pauses');
    await expect(pauses).toBeVisible();
    // The earlier wrong password on reception counts in the same window, so the pause may come before the fourth profile.
    for (const person of ['reception', 'processing', 'admin'] as const) await expect(pauses).toContainText(names[person]);
    await expect(pauses).toContainText('10');
    await pauses.scrollIntoViewIfNeeded();
    await manager.screenshot({ path: shot('attention-pause', info.project.name), animations: 'disabled' });
    // Management ends the pause early, with a confirmation and a reason; the security log keeps it.
    await pauses.getByTestId('clear-sign-in-pause').click();
    const dialog = manager.getByRole('dialog', { name: dayText.de.pauseClearTitle });
    await expect(dialog.getByRole('button', { name: de.cancel, exact: true }).last()).toBeFocused();
    await dialog.getByLabel(de.dangerReason).fill('TEST Kollege hat sich vertippt');
    await dialog.getByRole('button', { name: dayText.de.pauseClear, exact: true }).click();
    await expect(manager.getByText(dayText.de.pauseCleared)).toBeVisible();
    await expect(pauses).toContainText('TEST Kollege hat sich vertippt');
    await expect(pauses.getByTestId('clear-sign-in-pause')).toHaveCount(0);
    await manager.screenshot({ path: shot('attention-pause-cleared', info.project.name), animations: 'disabled' });
    // Password sign-in works again at once.
    await page.getByRole('button', { name: de.tilesUseTiles, exact: true }).click();
    await tileSignIn(page, 'processing'); await signedInAs(page, 'processing');
  } finally { await leadership.close(); }
});
