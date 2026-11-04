import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { accessOrigin, sessionState, signIn } from '../support/access-browser';

const sessionCookie = 'rs-studio-session';
const setsSessionCookie = (headers: { name: string; value: string }[]) => headers.some(header =>
  header.name.toLowerCase() === 'set-cookie' && header.value.startsWith(`${sessionCookie}=`));

test('an invalid-session GET does not mutate the authentication cookie', async ({ page }) => {
  const invalidToken = randomBytes(32).toString('base64url');
  const response = await page.request.get(`${accessOrigin}/api/staff-access/session`, {
    headers: { Cookie: `${sessionCookie}=${invalidToken}` },
  });
  expect(response.status()).toBe(200);
  expect(setsSessionCookie(response.headersArray())).toBe(false);
  const body = await response.json();
  expect(body.data.session === null).toBe(true);
  expect(response.headers()['cache-control']).toContain('no-store');
});

test('a delayed real invalid-session GET cannot erase a newer browser login cookie', async ({ page, context }) => {
  await page.goto('/login');
  await expect(page.getByTestId('access-screen')).toBeVisible();
  const invalidToken = randomBytes(32).toString('base64url');
  let releaseResponse!: () => void;
  const released = new Promise<void>(resolve => { releaseResponse = resolve; });
  let captureResponse!: (value: { status: number; changesSessionCookie: boolean }) => void;
  const captured = new Promise<{ status: number; changesSessionCookie: boolean }>(resolve => { captureResponse = resolve; });

  await page.route('**/api/staff-access/session?stale-cookie-race=1', async route => {
    // Keep the actual server response pending in the browser while a fresh login completes.
    const response = await route.fetch({ headers: { ...route.request().headers(), cookie: `${sessionCookie}=${invalidToken}` } });
    captureResponse({ status: response.status(), changesSessionCookie: setsSessionCookie(response.headersArray()) });
    await released;
    await route.fulfill({ response });
  });
  const stale = page.evaluate(async () => {
    const response = await fetch('/api/staff-access/session?stale-cookie-race=1', { credentials: 'same-origin', cache: 'no-store' });
    const body = await response.json();
    return { status: response.status, unauthenticated: body.data.session === null };
  });
  try {
    const actual = await captured;
    expect(actual.status).toBe(200);
    expect(actual.changesSessionCookie).toBe(false);
    const fresh = await signIn(page, 'owner', { navigate: false });
    const cookieBefore = (await context.cookies(accessOrigin)).find(cookie => cookie.name === sessionCookie)?.value;
    expect(Boolean(cookieBefore)).toBe(true);
    releaseResponse();
    expect(await stale).toEqual({ status: 200, unauthenticated: true });
    const cookieAfter = (await context.cookies(accessOrigin)).find(cookie => cookie.name === sessionCookie)?.value;
    // Compare booleans so a failed assertion never prints authentication tokens.
    expect(cookieBefore === cookieAfter).toBe(true);
    const state = await sessionState(page.request);
    expect(state.session?.contextId === fresh.contextId).toBe(true);
    expect(state.session?.employee.id === fresh.employee.id).toBe(true);
  } finally {
    releaseResponse();
    await stale.catch(() => undefined);
    await page.unroute('**/api/staff-access/session?stale-cookie-race=1');
  }
});
