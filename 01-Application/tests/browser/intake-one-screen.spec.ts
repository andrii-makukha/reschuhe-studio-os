import { expect, test, type Locator, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { german as de } from '../../src/localization/dictionaries/german';
import { russian as ru } from '../../src/localization/dictionaries/russian';
import { accessOrigin, sessionState, signIn } from '../support/access-browser';
import { command, data, post } from '../support/pricing-browser';
import type { IntakeContext } from '../../src/intake/intake-contract';

/**
 * S11 / F65 (owner decisions 13.12.2026): the intake on one screen. A new customer and a pair with a photo, service,
 * prepayment and agreement are accepted in at most 20 actions; the search keeps a scanner's first characters; a
 * repeated acceptance changes nothing; the draft survives a reload.
 */
const unique = () => randomUUID().slice(0, 8).toUpperCase();
const chip = (scope: Page | Locator, name: string) => scope.getByRole('radio', { name, exact: false }).or(scope.getByRole('checkbox', { name, exact: false })).first();

async function studio(page: Page) {
  const manager = await page.context().browser()!.newPage({ baseURL: accessOrigin });
  try {
    await signIn(manager, 'management'); await manager.goto('/settings?tab=studio');
    await manager.getByRole('banner').getByRole('button', { name: 'Русский', exact: true }).click();
    const issuer = manager.locator('#document-issuer'); await issuer.locator('summary').click();
    await issuer.getByLabel('Полное юридическое имя').fill('Musterstudio GmbH');
    await issuer.getByLabel('Полный адрес студии').fill('Musterweg 8, 83022 Rosenheim');
    await issuer.getByRole('button', { name: 'Сохранить реквизиты' }).click();
    await expect(issuer.getByRole('status')).toHaveText('Реквизиты сохранены');
    await expect(await command(manager, 'install-studio-list', { commandId: randomUUID(), taxConfigurationId: null })).toBeOK();
  } finally { await manager.close(); }
}
async function intake(page: Page, input: Record<string, unknown>) {
  const state = await sessionState(page.request);
  return page.request.post(`${accessOrigin}/api/intake`, { headers: { Origin: accessOrigin, 'X-CSRF-Token': state.session?.csrfToken ?? '' }, data: input });
}

test('a new customer and a pair are accepted on one screen in at most 20 actions, also again without duplicates', async ({ page }, info) => {
  test.setTimeout(120_000);
  page.setDefaultTimeout(10_000);
  await studio(page);
  await signIn(page, 'reception');
  await page.getByRole('button', { name: 'Русский', exact: true }).click();
  let actions = 0;
  const act = async (work: () => Promise<unknown>) => { actions++; await work(); };

  await page.goto('/operations');
  await page.locator('#page-heading').focus();
  await page.keyboard.press('g'); await page.keyboard.press('n');
  await expect(page).toHaveURL(/\/intake$/);
  const screen = page.getByTestId('intake-screen'), search = page.getByTestId('intake-search');
  await expect(search).toBeFocused();

  const name = 'TEST Annahme ' + unique();
  await act(() => page.keyboard.type(name));
  await act(() => page.keyboard.press('ControlOrMeta+Enter'));
  await expect(page.getByTestId('intake-new-name')).toHaveValue(name);
  await act(() => page.getByTestId('intake-new-phone').fill('+49 171 0000000'));
  await act(() => page.keyboard.press('Enter'));
  await expect(page.getByTestId('intake-customer')).toContainText(name);

  const pair = page.getByTestId('intake-pair-1');
  // The keyboard continues at the type of the pair; Space chooses the focused type.
  await expect(pair.locator('input[type=radio]').first()).toBeFocused();
  await act(() => chip(pair, 'Кроссовки').check());
  await act(() => pair.getByLabel(ru.inBrand).fill('Nike'));
  await act(() => page.getByTestId('intake-size-1').fill('42'));
  await act(() => chip(pair, 'Белый').check());
  await act(() => chip(pair, 'Гладкая кожа').check());
  await act(() => chip(pair, 'Лёгкое загрязнение').check());
  // The proposed rate (M for sneakers) and the proposed shelf need no action.
  const suggested = pair.locator('.intake-chip', { hasText: ru.inSuggested }).locator('input');
  await expect(suggested).toBeChecked();
  await expect(page.getByTestId('intake-shelf-1')).toHaveValue('');
  await expect(page.getByTestId('intake-shelf-1').locator('option').first()).toHaveText(/A-\d\d/);
  const photo = await sharp({ create: { width: 160, height: 120, channels: 3, background: '#276149' } }).jpeg().toBuffer();
  await act(() => page.getByTestId('intake-photo-file-1').setInputFiles([{ name: 'a.jpg', mimeType: 'image/jpeg', buffer: photo }, { name: 'b.jpg', mimeType: 'image/jpeg', buffer: photo }]));
  await expect(pair.locator('.intake-thumbs img')).toHaveCount(2);
  await act(() => chip(page, ru.inPrepaid).check());
  await act(() => chip(page, ru.inPaidTill).check());
  await act(() => page.getByLabel(ru.inPaidVerified).check());
  await act(() => page.getByTestId('intake-agreement').check());
  await expect(page.getByTestId('intake-missing')).toHaveCount(0);
  await expect(page.getByTestId('intake-total')).toContainText('от');
  await screen.screenshot({ path: info.outputPath('intake-before-accept.png'), animations: 'disabled' });

  // A lost answer: the server accepts, but the screen receives an error; the second press repeats the same command.
  let first = true, body = '', again = '';
  await page.route('**/api/intake', async route => {
    const request = route.request().postDataJSON() as { action?: string };
    if (request.action === 'accept' && first) { first = false; body = route.request().postData() ?? ''; await route.fetch(); await route.fulfill({ status: 500, json: { ok: false, error: 'UNKNOWN' } }); return; }
    if (request.action === 'accept') again = route.request().postData() ?? '';
    await route.continue();
  });
  await act(() => page.keyboard.press('ControlOrMeta+Enter'));
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByTestId('intake-accept').click();
  const accepted = page.getByTestId('intake-accepted');
  await expect(accepted).toContainText(/Заказ RS-\S+ принят/);
  await expect(accepted).toContainText(/AS-\d+/);
  await expect(accepted).toContainText(/Документ \S+ выпущен/);
  expect(JSON.parse(body)).toMatchObject({ action: 'accept', payment: { choice: 'paid', source: 'till' } });
  expect((JSON.parse(again) as { commandId: string }).commandId).toBe((JSON.parse(body) as { commandId: string }).commandId);
  expect(actions).toBeLessThanOrEqual(20);
  await accepted.screenshot({ path: info.outputPath('intake-accepted.png'), animations: 'disabled' });

  // The order exists once, with one pair, the shelf taken and the photos copied to the visit.
  const orderId = await accepted.getByRole('link', { name: ru.inOpenOrder }).getAttribute('href').then(href => href!.split('/')[2]!.split('#')[0]!);
  const context = await data<IntakeContext>(await intake(page, { action: 'context' }));
  expect(Object.values(context.occupied).reduce((sum, n) => sum + n, 0)).toBeGreaterThanOrEqual(1);
  const detail = await data<{ items: unknown[] }>(await post(page, 'order-workspace', 'get-order', { id: orderId }));
  expect(detail.items).toHaveLength(1);
  await expect(page.getByTestId('intake-next')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(search).toBeFocused();
  await writeFile(info.outputPath('intake-actions.json'), JSON.stringify({ browser: info.project.name, actions, limit: 20 }, null, 2));
});

test('the search keeps a scanner\'s characters and the draft survives a reload', async ({ page }) => {
  test.setTimeout(90_000);
  await studio(page);
  await signIn(page, 'reception');
  const name = 'TEST Entwurf ' + unique();
  await expect(await post(page, 'customer-workspace', 'create-private', { commandId: randomUUID(), displayName: name })).toBeOK();
  await page.goto('/intake');
  // A scanner types at once after the page opens: nothing is lost.
  await page.keyboard.type(name, { delay: 0 });
  await expect(page.getByTestId('intake-search')).toHaveValue(name);
  await expect(page.getByRole('listbox').getByRole('option').first()).toContainText(name);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('intake-customer')).toContainText(name);
  const pair = page.getByTestId('intake-pair-1');
  // A photo before the type is chosen asks for the type (owner report 14.12.2026: a generic "not found" was shown).
  const early = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#276149' } }).jpeg().toBuffer();
  await page.getByTestId('intake-photo-file-1').setInputFiles([{ name: 'early.jpg', mimeType: 'image/jpeg', buffer: early }]);
  await expect(pair).toContainText(de.inPhotoNeedsType);
  await expect(pair).not.toContainText(de.inErrorNotAvailable);
  await pair.getByRole('radio', { name: 'Stiefel', exact: true }).check();
  await chip(pair, 'Stark verschmutzt').check();
  await expect(page.locator('.intake-save')).toHaveText(de.inSaved);
  // Boots are proposed as L, so their shelf is behind the counter (zone B).
  await expect(page.getByTestId('intake-shelf-1').locator('option').first()).toHaveText(/B-\d\d/);
  await page.reload();
  await expect(page.getByRole('button', { name: new RegExp(name) })).toBeVisible();
  await page.getByRole('button', { name: new RegExp(name) }).click();
  await expect(page.getByTestId('intake-customer')).toContainText(name);
  await expect(page.getByTestId('intake-pair-1').getByRole('radio', { name: 'Stiefel', exact: true })).toBeChecked();
  // F65.1: a photo is staged, then the intake is cancelled.
  const photo = await sharp({ create: { width: 160, height: 120, channels: 3, background: '#276149' } }).jpeg().toBuffer();
  await page.getByTestId('intake-photo-file-1').setInputFiles([{ name: 'a.jpg', mimeType: 'image/jpeg', buffer: photo }]);
  await expect(page.getByTestId('intake-pair-1').locator('.intake-thumbs img')).toHaveCount(1);
  const number = (await page.getByTestId('intake-customer').innerText()).split(' · ')[1]!.trim();
  const orderId = (await (await intake(page, { action: 'context' })).json() as { data: IntakeContext }).data.drafts.find(draft => draft.customerNumber === number)!.orderId;
  // Cancelling empties the draft; it is no longer offered.
  await page.getByRole('button', { name: de.inCancel }).click();
  await expect(page.getByTestId('intake-search')).toBeFocused();
  await expect(page.getByRole('button', { name: new RegExp(name) })).toHaveCount(0);
  // Its photo is gone, and nothing new is in the order list or its search; only "Cancelled intakes" shows it.
  expect((await (await intake(page, { action: 'draft', orderId })).json() as { data: { pairs: unknown[] } }).data.pairs).toEqual([]);
  await page.goto('/orders');
  await page.getByTestId('order-search').fill(number);
  await expect(page.locator('.access-table-message, [data-testid="order-row"]').first()).toBeVisible();
  await expect(page.getByTestId('order-row')).toHaveCount(0);
  await page.getByTestId('order-lifecycle-filter').selectOption('CancelledIntake');
  await expect(page.getByTestId('order-row')).toHaveCount(1);
  const row = page.getByRole('row').filter({ has: page.getByTestId('order-row') });
  await expect(row.getByTestId('order-row')).toContainText(de.orderCancelledIntake);
  await expect(row).toContainText(name);
  await expect(row.locator('.badge, [class*="badge"]').first()).toHaveText(de.orderCancelledIntake);
});

const shot = (name: string, project: string) => `../05-Test-Reports/s11-f65-intake/${name}-${project}${process.env.RS_BROWSER_RUN ? `-${process.env.RS_BROWSER_RUN}` : ''}.png`;

test('"Kamera" while the autosave runs waits for it: one draft, the saved pair, no "not found" (owner report 14.12.2026)', async ({ page }) => {
  test.setTimeout(90_000);
  await studio(page);
  await signIn(page, 'reception');
  const name = 'TEST Kamera ' + unique();
  await expect(await post(page, 'customer-workspace', 'create-private', { commandId: randomUUID(), displayName: name })).toBeOK();
  // The native camera window is not opened in a test: the request is answered as if the camera did not start.
  const captured: Record<string, unknown>[] = [];
  await page.route('**/api/intake/capture', route => { captured.push(route.request().postDataJSON()); return route.fulfill({ status: 409, json: { ok: false, error: 'CAMERA_NOT_STARTED' } }); });
  // The answer to an autosave is held while the camera button is pressed.
  // Saves keep the order they were sent in, as on the studio Mac: a save sent meanwhile reaches the server after it.
  let hold: (() => void) | null = null, armed = false, previous: Promise<unknown> = Promise.resolve();
  await page.route('**/api/intake', async route => {
    if (route.request().postDataJSON()?.action !== 'save') return route.continue();
    const before = previous;
    let done!: () => void; previous = new Promise<void>(resolve => { done = resolve; });
    await before;
    if (armed) { armed = false; await new Promise<void>(resolve => { hold = resolve; }); hold = null; }
    try { await route.fetch().then(response => route.fulfill({ response })); } finally { done(); }
  });
  const release = async () => { await expect.poll(() => hold !== null).toBe(true); hold!(); };
  await page.goto('/intake');
  await page.getByTestId('intake-search').fill(name);
  await expect(page.getByRole('listbox').getByRole('option').first()).toContainText(name);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('intake-customer')).toContainText(name);
  const pair = page.getByTestId('intake-pair-1');
  // 1. The first autosave (it creates the draft) is held; the camera is pressed meanwhile.
  armed = true;
  await pair.getByRole('radio', { name: 'Stiefel', exact: true }).check();
  await expect.poll(() => hold !== null).toBe(true);
  await pair.getByRole('button', { name: de.inCamera, exact: true }).click();
  await release();
  await expect.poll(() => captured.length).toBe(1);
  // 2. A later autosave (the draft exists, so it carries a version) is held; the camera is pressed again.
  armed = true;
  await chip(pair, 'Stark verschmutzt').check();
  await expect.poll(() => hold !== null).toBe(true);
  await pair.getByRole('button', { name: de.inCamera, exact: true }).click();
  await release();
  await expect.poll(() => captured.length).toBe(2);
  expect(captured.map(body => body.itemId)).toEqual([captured[0]!.itemId, captured[0]!.itemId]);
  expect(captured[0]).toMatchObject({ itemId: expect.any(String), orderId: expect.any(String) });
  // The camera's own problem is said plainly; nothing reads "not found".
  await expect(pair).toContainText(de.ppCameraNotStarted);
  await expect(page.getByTestId('intake-screen')).not.toContainText(de.inErrorNotAvailable);
  await expect(page.locator('.intake-save')).toHaveText(de.inSaved);
  const drafts = (await (await intake(page, { action: 'context' })).json() as { data: IntakeContext }).data.drafts.filter(draft => draft.customerName === name);
  expect(drafts).toHaveLength(1);
});

test('evidence: unfinished intakes, and the filled screen in German and Russian', async ({ page }, info) => {
  test.setTimeout(120_000);
  page.setDefaultTimeout(10_000);
  await page.setViewportSize({ width: 1440, height: 1100 });
  await studio(page);
  await signIn(page, 'reception');
  // An unfinished intake of another customer, left by this employee.
  const waiting = 'TEST Wartet ' + unique(), current = 'TEST Annahme ' + unique();
  for (const displayName of [waiting, current]) await expect(await post(page, 'customer-workspace', 'create-private', { commandId: randomUUID(), displayName })).toBeOK();
  const customers = await data<{ items: { id: string; displayName: string }[] }>(await post(page, 'customer-workspace', 'search', { kind: 'B2C', query: waiting, limit: 5 }));
  await expect(await intake(page, { action: 'save', orderId: null, expectedVersion: null, customerId: customers.items[0]!.id, locale: 'de',
    pairs: [{ key: randomUUID(), itemId: null, assetId: null, type: 'loafer', brand: 'Tod\'s', model: '', size: '41', colors: ['brown'], materials: ['suede'], conditions: ['moderate'], defects: [] }] })).toBeOK();

  await page.goto('/intake');
  const screen = page.getByTestId('intake-screen');
  await expect(page.getByRole('button', { name: new RegExp(waiting) })).toBeVisible();
  await screen.screenshot({ path: shot('drafts-de', info.project.name), animations: 'disabled' });

  await page.keyboard.type(current);
  await expect(page.getByRole('listbox').getByRole('option').first()).toContainText(current);
  await page.keyboard.press('Enter');
  const first = page.getByTestId('intake-pair-1');
  await chip(first, 'Sneaker').check();
  await first.getByLabel(de.inBrand).fill('Nike');
  await page.getByTestId('intake-size-1').fill('42');
  await chip(first, 'Weiß').check();
  await chip(first, 'Glattleder').check();
  await chip(first, 'Leicht verschmutzt').check();
  await chip(first, 'Imprägnierung').check();
  await page.getByRole('button', { name: new RegExp(de.inAddPair.replace('+', '\\+')) }).click();
  const second = page.getByTestId('intake-pair-2');
  await second.getByRole('radio', { name: 'Stiefel', exact: true }).check();
  await page.getByTestId('intake-size-2').fill('39');
  await chip(second, 'Stark verschmutzt').check();
  await chip(page, de.inPayAtPickup).check();
  await page.getByTestId('intake-agreement').check();
  await expect(page.locator('.intake-save')).toHaveText(de.inSaved);
  await expect(page.getByTestId('intake-missing')).toHaveCount(0);
  await screen.screenshot({ path: shot('intake-de', info.project.name), animations: 'disabled' });

  await page.getByRole('button', { name: 'Русский', exact: true }).click();
  await expect(page.locator('#page-heading')).toContainText('какие пары?');
  await expect(page.getByTestId('intake-accept')).toContainText(ru.inAccept);
  await screen.screenshot({ path: shot('intake-ru', info.project.name), animations: 'disabled' });
});
