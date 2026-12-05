import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { german } from '../../src/localization/dictionaries/german';
import { russian } from '../../src/localization/dictionaries/russian';
import { accessFixture, accessOrigin, loginUi, sessionState } from '../support/access-browser';

// The Mac app's keychain bridge (native/studio-app.m) is replaced by an in-memory stand-in held by the test
// process, so the sign-in screen, the server and sign-out are checked end to end. Touch ID itself is a manual
// check in the installed app (05-Test-Reports/s10-mac-app).
type Stored = { employeeId: string; displayName: string; token: string };
async function fakeMacApp(page: Page, options: { touchId?: () => boolean } = {}) {
  const items = new Map<string, Stored>();
  const calls: string[] = [];
  await page.exposeFunction('__rsKeychainTest', (message: Record<string, string>) => {
    calls.push(message.op!);
    const allowed = options.touchId?.() ?? true;
    if (message.op === 'list') return { ok: true, entries: [...items.values()].map(({ employeeId, displayName }) => ({ employeeId, displayName })) };
    if (message.op === 'forget') { items.delete(message.employeeId!); return { ok: true }; }
    if (message.op === 'replace') { const item = items.get(message.employeeId!); if (!item) return { ok: false }; item.token = message.token!; return { ok: true }; }
    if (!allowed) return { ok: false };
    if (message.op === 'store') { items.set(message.employeeId!, { employeeId: message.employeeId!, displayName: message.displayName!, token: message.token! }); return { ok: true }; }
    if (message.op === 'unlock') { const item = items.get(message.employeeId!); return item ? { ok: true, token: item.token } : { ok: false }; }
    return { ok: false };
  });
  await page.addInitScript(() => {
    const bridge = { postMessage: (message: unknown) => (window as unknown as { __rsKeychainTest: (value: unknown) => Promise<unknown> }).__rsKeychainTest(message) };
    Object.defineProperty(window, 'webkit', { value: { messageHandlers: { rsKeychain: bridge } }, configurable: true });
  });
  return { items, calls };
}
async function remember(page: Page, account: string) {
  const person = accessFixture(account);
  await expect(page.getByRole('heading', { name: german.accessLoginTitle, exact: true })).toBeVisible();
  await page.getByLabel(german.accessRememberMac, { exact: true }).check();
  await loginUi(page, person.login, person.password);
  await expect(page.getByTestId('app-shell')).toBeVisible();
}

test('management stays signed in on this Mac with Touch ID until an explicit sign-out', async ({ page, context }) => {
  const mac = await fakeMacApp(page);
  await page.goto('/login');
  await expect(page.getByText(german.accessRememberMacHelp, { exact: true })).toBeVisible();
  await remember(page, 'management');
  expect(mac.items.size).toBe(1);
  const first = { ...[...mac.items.values()][0]! };
  expect(first.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage }, cookie: document.cookie }))).not.toContain(first.token);

  // Closing the app ends the server session; the remembered sign-in remains.
  await context.clearCookies();
  await page.goto('/login');
  const resume = page.getByRole('button', { name: `${german.accessResumeWithTouchId}: ${first.displayName}`, exact: true });
  await expect(resume).toBeVisible();
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(results.violations.map(item => item.id)).toEqual([]);
  await resume.click();
  await expect(page.getByTestId('app-shell')).toBeVisible();
  const rotated = mac.items.get(first.employeeId)!.token;
  expect(rotated).not.toBe(first.token);

  // An explicit sign-out forgets it here and ends it on the server.
  await page.getByRole('button', { name: german.accessSignOut, exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect.poll(() => mac.items.size).toBe(0);
  await expect(page.getByTestId('remembered-sign-in')).toHaveCount(0);
  const state = await sessionState(page.request);
  const replay = await page.request.post(`${accessOrigin}/api/staff-access/resume-remembered`, { headers: { Origin: accessOrigin, 'X-CSRF-Token': state.loginCsrfToken }, data: { deviceToken: rotated } });
  expect(replay.status()).toBe(401);
});

test('reception is never remembered and a cancelled Touch ID keeps the password sign-in', async ({ page, context }) => {
  let touchId = true;
  const mac = await fakeMacApp(page, { touchId: () => touchId });
  await page.goto('/login');
  await remember(page, 'reception');
  expect(mac.items.size).toBe(0);
  expect(mac.calls).not.toContain('store');

  await page.getByRole('button', { name: german.accessSignOut, exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  touchId = false;
  await remember(page, 'admin');
  expect(mac.items.size).toBe(0);

  touchId = true;
  await page.getByRole('button', { name: german.accessSignOut, exact: true }).click();
  await remember(page, 'admin');
  expect(mac.items.size).toBe(1);
  await context.clearCookies();
  await page.goto('/login');
  touchId = false;
  await page.getByRole('button', { name: new RegExp(`^${german.accessResumeWithTouchId}: `) }).click();
  await expect(page.getByRole('heading', { name: german.accessLoginTitle, exact: true })).toBeVisible();
  await expect(page.getByTestId('app-shell')).toHaveCount(0);
});

test('a remembered sign-in ended on the server is removed from this Mac; Russian labels; no offer in a browser', async ({ page, context, browser }) => {
  const mac = await fakeMacApp(page);
  await page.goto('/login');
  await remember(page, 'admin');
  const stored = [...mac.items.values()][0]!;
  // Another device copy uses the token first: the server rotates it, so this Mac's copy is now stale.
  const state = await sessionState(page.request);
  const elsewhere = await page.request.post(`${accessOrigin}/api/staff-access/resume-remembered`, { headers: { Origin: accessOrigin, 'X-CSRF-Token': state.loginCsrfToken }, data: { deviceToken: stored.token } });
  expect(elsewhere.status()).toBe(200);
  await context.clearCookies();
  await page.goto('/login');
  await page.getByRole('button', { name: 'Русский', exact: true }).click();
  await page.getByRole('button', { name: `${russian.accessResumeWithTouchId}: ${stored.displayName}`, exact: true }).click();
  await expect(page.getByText(russian.accessRememberedEnded, { exact: true })).toBeVisible();
  expect(mac.items.size).toBe(0);
  await expect(page.getByLabel(russian.accessRememberMac, { exact: true })).toBeVisible();

  const plain = await browser.newPage();
  await plain.goto(`${accessOrigin}/login`);
  await expect(plain.getByRole('heading', { name: german.accessLoginTitle, exact: true })).toBeVisible();
  await expect(plain.getByLabel(german.accessRememberMac, { exact: true })).toHaveCount(0);
  await plain.close();
});
