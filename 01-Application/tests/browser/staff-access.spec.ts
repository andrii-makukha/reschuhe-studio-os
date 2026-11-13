import { expect, request as isolatedRequest, test, type Locator, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { randomBytes, randomUUID } from 'node:crypto';
import { german, type Dictionary } from '../../src/localization/dictionaries/german';
import { russian } from '../../src/localization/dictionaries/russian';
import type { AccessEmployee } from '../../src/staff-access/access-contract';
import { accessCommand, accessFixture, accessOrigin, sessionState, signIn } from '../support/access-browser';

const randomPassword = () => randomBytes(32).toString('base64url');
const randomLogin = (prefix: string) => `${prefix}-${randomUUID().slice(0, 12)}`;

/** Keep real fixture secrets out of Playwright fill-call diagnostics and screenshots. */
async function secretInput(locator: Locator, secret: string) {
  await locator.evaluate((node, value) => {
    if (!(node instanceof HTMLInputElement)) throw new Error('Expected password input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(node, value);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  }, secret);
}
async function loginUi(page: Page, login: string, password: string, labels: Dictionary = german) {
  await expect(page.getByRole('heading', { name: labels.accessLoginTitle, exact: true })).toBeVisible();
  await page.getByLabel(labels.accessLogin, { exact: true }).fill(login);
  await secretInput(page.getByLabel(labels.accessPassword, { exact: true }), password);
  await page.getByRole('button', { name: labels.accessSignIn, exact: true }).click();
}
async function noAccessibilityViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(results.violations.map(item => ({ id: item.id, impact: item.impact }))).toEqual([]);
}
function recordLink(page: Page, href: string) {
  return page.locator(`a[href="${href}"],a[href^="${href}?"]`).first();
}
async function employeeList(page: Page): Promise<AccessEmployee[]> {
  const response = await page.request.get(`${accessOrigin}/api/staff-access/employees`);
  expect(response.status()).toBe(200);
  return (await response.json()).data.employees;
}

test('anonymous DE/RU login preserves guest language, accepts paste, masks secrets and reports generic failure', async ({ page }, info) => {
  await page.setViewportSize({ width: 1512, height: 982 });
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: german.accessLoginTitle, exact: true })).toBeVisible();
  await noAccessibilityViolations(page);
  await page.screenshot({ path: `../05-Test-Reports/stage-06-regression-login-${info.project.name}${process.env.RS_BROWSER_RUN ? `-${process.env.RS_BROWSER_RUN}` : ''}.png`, fullPage: true });
  // CSS text scaling is measured separately; this is not browser zoom.
  const enlargedText = await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  expect(await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))).toBeGreaterThanOrEqual(32);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await expect(page.getByRole('button', { name: german.accessSignIn, exact: true })).toBeVisible();
  await page.screenshot({ path: `../05-Test-Reports/stage-06-regression-login-text200-${info.project.name}${process.env.RS_BROWSER_RUN ? `-${process.env.RS_BROWSER_RUN}` : ''}.png`, fullPage: true });
  await enlargedText.evaluate(node => node.parentNode?.removeChild(node));
  await page.getByRole('button', { name: german.russianLanguage, exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  await page.reload();
  await expect(page.getByRole('heading', { name: russian.accessLoginTitle, exact: true })).toBeVisible();
  await page.screenshot({ path: `../05-Test-Reports/stage-06-regression-login-ru-${info.project.name}${process.env.RS_BROWSER_RUN ? `-${process.env.RS_BROWSER_RUN}` : ''}.png`, fullPage: true });
  await page.getByRole('button', { name: russian.germanLanguage, exact: true }).click();
  const password = page.getByLabel(german.accessPassword, { exact: true });
  await page.getByLabel(german.accessLogin, { exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(password).toBeFocused();
  // This public sample is not a credential. Dispatch paste, then browser text insertion.
  const pasteAllowed = await password.evaluate(node => {
    const clipboard = new DataTransfer(); clipboard.setData('text/plain', 'Synthetic paste sample');
    return node.dispatchEvent(new ClipboardEvent('paste', { clipboardData: clipboard, bubbles: true, cancelable: true }));
  });
  expect(pasteAllowed).toBe(true);
  await page.keyboard.insertText('Synthetic paste sample');
  await expect(password).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: german.accessShowPassword, exact: true }).click();
  await expect(password).toHaveAttribute('type', 'text');
  expect(await password.evaluate(node => (node as HTMLInputElement).value === 'Synthetic paste sample')).toBe(true);
  await page.getByRole('button', { name: german.accessHidePassword, exact: true }).click();
  await password.fill('');
  for (const login of [randomLogin('absent'), accessFixture().login]) {
    await loginUi(page, login, randomPassword());
    await expect(page.getByText(german.accessInvalidCredentials, { exact: true })).toBeVisible();
    expect(await password.evaluate(node => (node as HTMLInputElement).value.length)).toBe(0);
  }
  await page.getByRole('button', { name: german.russianLanguage, exact: true }).click();
  await expect(page.getByText(russian.accessInvalidCredentials, { exact: true })).toBeVisible();
  expect((await sessionState(page.request)).session).toBeNull();
});

test('temporary employee must change password, mismatch relocalizes and logout clears the prior username', async ({ page }) => {
  await signIn(page);
  const login = randomLogin('temporary'), temporary = randomPassword(), personal = randomPassword();
  const created = await accessCommand(page, 'create-employee', { login, displayName: 'TEST temporary employee', locale: 'de', roles: ['ProcessingEmployee'], password: temporary, commandId: randomUUID() });
  expect(created.status()).toBe(201);
  await page.getByRole('button', { name: german.accessSignOut, exact: true }).click();
  await loginUi(page, login, temporary);
  await expect(page.getByRole('heading', { name: german.accessPasswordRequired, exact: true })).toBeVisible();
  await expect(page.getByTestId('app-shell')).toHaveCount(0);
  await page.getByRole('button', { name: german.accessSignOut, exact: true }).click();
  await expect(page.getByLabel(german.accessLogin, { exact: true })).toHaveValue('');
  await loginUi(page, login, temporary);
  await expect(page.getByRole('heading', { name: german.accessPasswordRequired, exact: true })).toBeVisible();
  await secretInput(page.getByLabel(german.accessCurrentPassword, { exact: true }), temporary);
  await secretInput(page.getByLabel(german.accessNewPassword, { exact: true }), personal);
  await secretInput(page.getByLabel(german.accessConfirmPassword, { exact: true }), randomPassword());
  await page.getByRole('button', { name: german.accessChangePassword, exact: true }).click();
  await expect(page.getByText(german.accessPasswordMismatch, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: german.russianLanguage, exact: true }).click();
  await expect(page.getByText(russian.accessPasswordMismatch, { exact: true })).toBeVisible();
  await expect(page.getByText(german.accessPasswordMismatch, { exact: true })).toHaveCount(0);
  await secretInput(page.getByLabel(russian.accessConfirmPassword, { exact: true }), personal);
  await page.getByRole('button', { name: russian.accessChangePassword, exact: true }).click();
  await expect(page.getByRole('heading', { name: german.accessLoginTitle, exact: true })).toBeVisible();
  await expect(page.getByLabel(german.accessLogin, { exact: true })).toHaveValue('');
  await loginUi(page, login, personal);
  await expect(page.getByTestId('app-shell')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  expect((await sessionState(page.request)).session!.employee.mustChangePassword).toBe(false);
  await page.getByRole('button', { name: russian.accessSignOut, exact: true }).click();
  await expect(page.getByLabel(german.accessLogin, { exact: true })).toHaveValue('');
});

test('administrator creates, edits role checkboxes and deactivates an employee through settings', async ({ page }, info) => {
  await signIn(page);
  await page.goto('/settings');
  const login = randomLogin('settings'), password = randomPassword();
  await page.getByRole('button', { name: german.accessCreateEmployee, exact: true }).click();
  const create = page.getByRole('dialog', { name: german.accessCreateEmployee, exact: true });
  await create.getByLabel(german.accessLogin, { exact: true }).fill(login);
  await create.getByLabel(german.accessDisplayName, { exact: true }).fill('TEST UI created employee');
  await create.getByRole('checkbox', { name: german.accessRoleProcessing, exact: true }).uncheck();
  await create.getByRole('checkbox', { name: german.accessRoleReception, exact: true }).check();
  await secretInput(create.getByLabel(german.accessTemporaryPassword, { exact: true }), password);
  await create.getByRole('button', { name: german.accessCreateEmployee, exact: true }).click();
  await expect(create).not.toBeVisible();
  const row = page.getByRole('row').filter({ hasText: login });
  await expect(row.getByText(german.accessRoleReception, { exact: true })).toBeVisible();
  await row.getByRole('button', { name: german.accessEditEmployee, exact: true }).click();
  const edit = page.getByRole('dialog', { name: german.accessEditEmployee, exact: true });
  await edit.getByLabel(german.accessDisplayName, { exact: true }).fill('TEST UI updated employee');
  await edit.getByRole('checkbox', { name: german.accessRoleManagement, exact: true }).check();
  await edit.getByRole('checkbox', { name: german.accessActive, exact: true }).uncheck();
  await edit.getByRole('button', { name: german.accessSaveEmployee, exact: true }).click();
  await expect(edit).not.toBeVisible();
  await expect(row.getByText('TEST UI updated employee', { exact: true })).toBeVisible();
  await expect(row.getByText(german.accessRoleManagement, { exact: true })).toBeVisible();
  await expect(row.getByText(german.accessInactive, { exact: true })).toBeVisible();
  const employee = (await employeeList(page)).find(item => item.login === login)!;
  expect(employee.active).toBe(false); expect([...employee.roles].sort()).toEqual(['Management', 'Reception']);
  await noAccessibilityViolations(page);
  await page.screenshot({ path: `../05-Test-Reports/stage-06-regression-staff-${info.project.name}${process.env.RS_BROWSER_RUN ? `-${process.env.RS_BROWSER_RUN}` : ''}.png`, fullPage: true });
  await page.getByRole('button', { name: german.russianLanguage, exact: true }).first().click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  await noAccessibilityViolations(page);
  await page.screenshot({ path: `../05-Test-Reports/stage-06-regression-staff-ru-${info.project.name}${process.env.RS_BROWSER_RUN ? `-${process.env.RS_BROWSER_RUN}` : ''}.png`, fullPage: true });
  await page.getByRole('button', { name: russian.germanLanguage, exact: true }).first().click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  await page.getByRole('button', { name: german.accessSignOut, exact: true }).click();
  await loginUi(page, login, password);
  await expect(page.getByText(german.accessInvalidCredentials, { exact: true })).toBeVisible();
  await expect(page.getByTestId('app-shell')).toHaveCount(0);
});

const roleCases = [
  { fixture: 'admin', allowed: ['/operations', '/settings'], hidden: ['/customers', '/processing', '/finance'], denied: '/finance', staff: true },
  { fixture: 'management', allowed: ['/operations', '/customers', '/processing', '/finance', '/reports', '/settings'], hidden: [], denied: null, staff: false },
  { fixture: 'reception', allowed: ['/customers', '/organizations', '/orders', '/documents', '/communication'], hidden: ['/processing', '/finance', '/reports'], denied: '/finance', staff: false },
  { fixture: 'processing', allowed: ['/operations', '/processing', '/settings'], hidden: ['/customers', '/organizations', '/orders', '/finance'], denied: '/customers/demo-customer-001', staff: false },
] as const;
for (const role of roleCases) {
  test(`${role.fixture} navigation and direct page access follow server permissions`, async ({ page }, info) => {
    await signIn(page, role.fixture);
    for (const route of role.allowed) await expect(page.locator(`.sidebar nav a[href="${route}"]`)).toBeVisible();
    for (const route of role.hidden) await expect(page.locator(`.sidebar nav a[href="${route}"]`)).toHaveCount(0);
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: german.accessOwnProfile, exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: german.accessStaffHeading, exact: true })).toHaveCount(role.staff ? 1 : 0);
    if (role.denied) {
      await page.goto(role.denied);
      await expect(page.getByRole('heading', { name: german.accessDeniedTitle, exact: true }).first()).toBeVisible();
      await expect(page.getByTestId('customer-search')).toHaveCount(0);
      if (role.fixture === 'processing') {
        await noAccessibilityViolations(page);
        await page.screenshot({ path: `../05-Test-Reports/stage-06-regression-denied-${info.project.name}${process.env.RS_BROWSER_RUN ? `-${process.env.RS_BROWSER_RUN}` : ''}.png`, fullPage: true });
        await page.getByRole('button', { name: german.russianLanguage, exact: true }).first().click();
        await expect(page.getByRole('heading', { name: russian.accessDeniedTitle, exact: true }).first()).toBeVisible();
        await noAccessibilityViolations(page);
        await page.screenshot({ path: `../05-Test-Reports/stage-06-regression-denied-ru-${info.project.name}${process.env.RS_BROWSER_RUN ? `-${process.env.RS_BROWSER_RUN}` : ''}.png`, fullPage: true });
      }
    } else {
      await page.goto('/finance');
      await expect(page.getByTestId('app-shell')).toBeVisible();
      expect((await page.request.get(`${accessOrigin}/api/staff-access/employees`)).status()).toBe(403);
    }
  });
}

test('cross-tab logout and another account discard previous DEMO drafts including browser history', async ({ page, context }) => {
  await signIn(page);
  await page.goto('/customers');
  await page.getByRole('button', { name: german.demoEnable, exact: true }).click();
  await recordLink(page, '/customers/demo-customer-001').click();
  await page.getByRole('button', { name: german.newOrder, exact: true }).click();
  const draft = page.getByRole('dialog');
  const marker = `TEST private draft ${randomUUID()}`;
  await draft.getByLabel(german.draftNotes, { exact: true }).fill(marker);
  await draft.getByTestId('draft-quantity').fill('3');
  await draft.press('Escape');
  const other = await context.newPage();
  await other.goto('/operations');
  await expect(other.getByTestId('app-shell')).toBeVisible();
  await other.getByRole('button', { name: german.accessSignOut, exact: true }).click();
  await expect(page.getByTestId('app-shell')).toHaveCount(0);
  await expect(page.getByTestId('access-screen')).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId('app-shell')).toHaveCount(0);
  // Hiding private content is immediate; completing both tabs' server logout is asynchronous.
  await expect.poll(async () => (await sessionState(other.request)).session === null, { timeout: 15_000 }).toBe(true);
  await expect(other.getByRole('heading', { name: german.accessLoginTitle, exact: true })).toBeVisible({ timeout: 15_000 });
  const reception = accessFixture('reception');
  await loginUi(other, reception.login, reception.password);
  await expect(other.getByTestId('app-shell')).toBeVisible();
  await expect(page.getByTestId('app-shell')).toBeVisible();
  await expect(page.getByTestId('demo-banner')).toHaveCount(0);
  await page.goto('/customers');
  await page.getByRole('button', { name: german.demoEnable, exact: true }).click();
  await recordLink(page, '/customers/demo-customer-001').click();
  await page.getByRole('button', { name: german.newOrder, exact: true }).click();
  await expect(page.getByRole('dialog').getByLabel(german.draftNotes, { exact: true })).toHaveValue('');
  await expect(page.getByText(marker, { exact: true })).toHaveCount(0);
  await page.getByRole('dialog').press('Escape');
  await other.getByRole('button', { name: german.accessSignOut, exact: true }).click();
  await expect(page.getByTestId('app-shell')).toHaveCount(0);
  await page.goBack();
  await expect(page.getByTestId('app-shell')).toHaveCount(0);
});

test('confirmed employee locale survives reload and login without overwriting the guest preference', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: german.accessLoginTitle, exact: true })).toBeVisible();
  await page.getByRole('button', { name: german.germanLanguage, exact: true }).click();
  const credential = accessFixture('management');
  await signIn(page, 'management');
  await page.getByRole('button', { name: german.russianLanguage, exact: true }).first().click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  expect((await sessionState(page.request)).session!.employee.locale).toBe('ru');
  expect(await page.evaluate(() => localStorage.getItem('reschuhe-studio-os.locale'))).toBe('de');
  await page.reload();
  await expect(page.getByTestId('app-shell')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  await page.getByRole('button', { name: russian.accessSignOut, exact: true }).click();
  await loginUi(page, credential.login, credential.password);
  await expect(page.getByTestId('app-shell')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  const current = (await sessionState(page.request)).session!;
  expect((await accessCommand(page, 'profile', { locale: 'de', expectedVersion: current.employee.version, commandId: randomUUID() })).status()).toBe(200);
});

test('reauthentication continues one UI create with its original commandId and one committed employee', async ({ page }) => {
  await signIn(page);
  await page.goto('/settings');
  const login = randomLogin('reauth'), password = randomPassword(), commandIds: string[] = [];
  // Explicit response-handling regression: only the first response is synthetic, before server mutation.
  // The real five-minute freshness boundary is independently tested in service tests.
  await page.route('**/api/staff-access/create-employee', async route => {
    const body: Record<string, unknown> = route.request().postDataJSON();
    commandIds.push(String(body.commandId));
    if (commandIds.length === 1) {
      await route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'REAUTHENTICATION_REQUIRED' }) });
    } else await route.continue();
  });
  await page.getByRole('button', { name: german.accessCreateEmployee, exact: true }).click();
  const editor = page.getByRole('dialog', { name: german.accessCreateEmployee, exact: true });
  await editor.getByLabel(german.accessLogin, { exact: true }).fill(login);
  await editor.getByLabel(german.accessDisplayName, { exact: true }).fill('TEST reauthenticated employee');
  await secretInput(editor.getByLabel(german.accessTemporaryPassword, { exact: true }), password);
  await editor.getByRole('button', { name: german.accessCreateEmployee, exact: true }).click();
  const challenge = page.getByRole('dialog', { name: german.accessConfirmIdentity, exact: true });
  await expect(challenge).toBeVisible();
  await secretInput(challenge.getByLabel(german.accessCurrentPassword, { exact: true }), accessFixture().password);
  const actualReauth = page.waitForResponse(response => response.url().endsWith('/api/staff-access/reauthenticate') && response.request().method() === 'POST');
  await challenge.getByRole('button', { name: german.accessConfirmAndContinue, exact: true }).click();
  expect((await actualReauth).status()).toBe(200);
  await expect(challenge).not.toBeVisible();
  await expect(editor).not.toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: login })).toHaveCount(1);
  expect(commandIds).toHaveLength(2); expect(commandIds[0]).toBe(commandIds[1]);
  expect((await employeeList(page)).filter(item => item.login === login)).toHaveLength(1);
});

// UI agent appends independent activity/profile, stale401 and abandoned-tab recovery regressions below.

test('delayed same-session activity cannot revert a confirmed employee locale', async ({ page }) => {
  await signIn(page, 'reception');
  await page.bringToFront();
  let releaseActivity!: () => void;
  let activityCaptured!: () => void;
  let originalVersion = 0;
  const release = new Promise<void>(resolve => { releaseActivity = resolve; });
  const captured = new Promise<void>(resolve => { activityCaptured = resolve; });
  await page.route('**/api/staff-access/activity', async route => {
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    const body = await response.text();
    originalVersion = JSON.parse(body).data.session.employee.version;
    activityCaptured();
    await release;
    await route.fulfill({ response, body });
  });
  const reply = page.waitForResponse(response => response.url().endsWith('/api/staff-access/activity'));
  try {
    await page.getByRole('heading', { name: german.navOverview, exact: true }).click();
    await captured;
    await page.getByRole('button', { name: german.russianLanguage, exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
    const committed = (await sessionState(page.request)).session!;
    expect(committed.employee.version).toBeGreaterThan(originalVersion);
    expect(committed.employee.locale).toBe('ru');
    releaseActivity();
    await reply;
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
    await page.reload();
    await expect(page.getByTestId('app-shell')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  } finally { releaseActivity(); }
});

test('a delayed genuine 401 from the previous session cannot clear a newly signed-in account', async ({ page }) => {
  const originalSession = await signIn(page, 'management');
  await page.bringToFront();
  const originalCookie = (await page.context().cookies(accessOrigin)).find(cookie => cookie.name === 'rs-studio-session');
  expect(Boolean(originalCookie)).toBe(true);
  // WebKit omits Cookie from intercepted request headers and route.fetch can use
  // the current browser cookie jar. Keep the old credential only in this isolated
  // Node HTTP context; never serialize it to the page, trace, report or storageState.
  const oldSessionHttp = await isolatedRequest.newContext({
    baseURL: accessOrigin,
    extraHTTPHeaders: { Cookie: `${originalCookie!.name}=${originalCookie!.value}`, Origin: accessOrigin, 'X-CSRF-Token': originalSession.csrfToken },
  });
  let releaseActivity!: () => void;
  let activityCaptured!: () => void;
  let lateResponse: { status: number; error: string } | null = null;
  const release = new Promise<void>(resolve => { releaseActivity = resolve; });
  const captured = new Promise<void>(resolve => { activityCaptured = resolve; });
  await page.route('**/api/staff-access/activity', async route => {
    activityCaptured();
    await release;
    const response = await oldSessionHttp.post('/api/staff-access/activity', { data: {} }).catch(() => { throw new Error('Isolated previous-session HTTP request failed'); });
    lateResponse = { status: response.status(), error: (await response.json()).error };
    await route.fulfill({ response });
  });
  const reply = page.waitForResponse(response => response.url().endsWith('/api/staff-access/activity'));
  void reply.catch(() => undefined);
  try {
    const before = await oldSessionHttp.get('/api/staff-access/session').catch(() => { throw new Error('Isolated previous-session verification failed'); });
    expect(before.status()).toBe(200);
    // Compare booleans so a failed assertion cannot print any session token or DTO.
    expect((await before.json()).data.session?.contextId === originalSession.contextId).toBe(true);
    await page.getByRole('heading', { name: german.navOverview, exact: true }).click();
    await captured;
    await page.getByRole('button', { name: german.accessSignOut, exact: true }).click();
    await expect(page.getByRole('heading', { name: german.accessLoginTitle, exact: true })).toBeVisible();
    const credential = accessFixture('processing');
    await loginUi(page, credential.login, credential.password);
    await expect(page.getByTestId('app-shell')).toBeVisible();
    releaseActivity();
    await reply;
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    expect(lateResponse).toEqual({ status: 401, error: 'UNAUTHENTICATED' });
    await expect(page.getByTestId('app-shell')).toBeVisible();
    expect((await sessionState(page.request)).session!.employee.login).toBe(credential.login);
    await expect(page.getByTestId('access-screen')).toHaveCount(0);
  } finally { releaseActivity(); await reply.catch(() => undefined); await oldSessionHttp.dispose(); }
});

test('an abandoned cross-tab identity transition stays closed and offers explicit recovery', async ({ page }) => {
  await signIn(page);
  await page.getByRole('button', { name: german.demoEnable, exact: true }).click();
  await expect(page.getByTestId('demo-banner')).toBeVisible();
  await page.clock.install();
  // Simulate the same public notification sent by a tab that closes before its refresh message.
  await page.evaluate(() => {
    const notification = new BroadcastChannel('reschuhe-studio-os.access');
    notification.postMessage({ type: 'invalidate' }); notification.close();
  });
  await expect(page.getByTestId('app-shell')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: german.accessChecking, exact: true })).toBeVisible();
  await page.clock.fastForward(20_001);
  await expect(page.getByRole('heading', { name: german.accessUnavailableTitle, exact: true })).toBeVisible();
  await expect(page.getByTestId('app-shell')).toHaveCount(0);
  await page.getByRole('button', { name: german.retry, exact: true }).click();
  await expect(page.getByTestId('app-shell')).toBeVisible();
  await expect(page.getByTestId('demo-banner')).toHaveCount(0);
});


test('history revalidation retains volatile workspace only after confirming the same server context', async ({ page }) => {
  const originalSession = await signIn(page);
  await page.goto('/customers');
  await page.getByRole('button', { name: german.demoEnable, exact: true }).click();
  await page.getByTestId('customer-search').fill('DEMO-K-001');
  let releaseVerification!: () => void;
  let verificationRequested!: () => void;
  const release = new Promise<void>(resolve => { releaseVerification = resolve; });
  const requested = new Promise<void>(resolve => { verificationRequested = resolve; });
  await page.route('**/api/staff-access/session', async route => {
    verificationRequested();
    await release;
    await route.continue();
  });
  try {
    // Deterministic lifecycle regression. Actual Back navigation is independently
    // exercised in workspace.spec; full-document reloads intentionally reset DEMO.
    await page.evaluate(() => {
      dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
      dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    await requested;
    await expect(page.getByTestId('app-shell')).toHaveCount(0);
    await expect(page.getByTestId('customer-search')).toHaveCount(0);
    releaseVerification();
    await expect(page.getByTestId('app-shell')).toBeVisible();
    expect((await sessionState(page.request)).session?.contextId === originalSession.contextId).toBe(true);
    await expect(page.getByTestId('demo-banner')).toBeVisible();
    await expect(page.getByTestId('customer-search')).toHaveValue('DEMO-K-001');
    await page.getByTestId('customer-search').fill('does-not-match-any-demo-customer');
    await expect(page.getByTestId('filtered-empty')).toBeVisible();
  } finally { releaseVerification(); await page.unroute('**/api/staff-access/session'); }
});

test('history revalidation discards the workspace when the server revokes its session', async ({ page }) => {
  const originalSession = await signIn(page);
  await page.goto('/customers');
  await page.getByRole('button', { name: german.demoEnable, exact: true }).click();
  await page.getByTestId('customer-search').fill('DEMO-K-001');
  await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  await expect(page.getByTestId('app-shell')).toHaveCount(0);
  await expect(page.getByTestId('customer-search')).toHaveCount(0);
  // A real server logout revokes the cached context while its business DOM is absent.
  expect((await accessCommand(page, 'logout')).status()).toBe(200);
  await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect(page.getByRole('heading', { name: german.accessLoginTitle, exact: true })).toBeVisible();
  await expect(page.getByTestId('app-shell')).toHaveCount(0);
  const credential = accessFixture();
  await loginUi(page, credential.login, credential.password);
  await expect(page.getByTestId('app-shell')).toBeVisible();
  expect((await sessionState(page.request)).session?.contextId !== originalSession.contextId).toBe(true);
  await page.goto('/customers');
  await expect(page.getByTestId('demo-banner')).toHaveCount(0);
  await page.getByRole('button', { name: german.demoEnable, exact: true }).click();
  await expect(page.getByTestId('customer-search')).toHaveValue('');
});
