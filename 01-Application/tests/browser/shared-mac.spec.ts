import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { german as de } from '../../src/localization/dictionaries/german';
import type { AccessEmployee } from '../../src/staff-access/access-contract';
import type { QueueLot, TreatmentFact } from '../../src/processing/queue-contract';
import { accessCommand, accessFixture, accessOrigin, loginUi, sessionState, signIn } from '../support/access-browser';
import { agree, data, post, price, registered, service, tax } from '../support/pricing-browser';
import { act, readQueue } from '../support/pickup-browser';
import { today } from '../support/shift-browser';

async function switchTo(page: Page, name: string) {
  await page.getByRole('button', { name: de.accessSignOut, exact: true }).click();
  await expect(page.getByTestId('app-shell')).toHaveCount(0);
  const employee = accessFixture(name);
  await loginUi(page, employee.login, employee.password);
  await expect(page.getByTestId('app-shell')).toBeVisible();
  expect((await sessionState(page.request)).session?.employee.id).toBe(employee.id);
}

async function openShift(page: Page) {
  await page.goto('/shifts');
  // During working hours the F74 shift bar offers the same button; the test uses the one on the shift clock.
  await page.getByTestId('shift-clock').getByRole('button', {name: de.shStart, exact: true}).click();
  await expect(page.getByTestId('shift-clock')).toHaveAttribute('data-state','working');
}
async function startLot(page: Page, lot: QueueLot) {
  await data(await act(page, {action:'claim', lotId:lot.id, expectedVersion:0, commandId:randomUUID()}));
  await page.goto('/processing');
  const card = page.locator('[data-lot-id="'+lot.id+'"]');
  await card.getByRole('button', {name:de.workStart, exact:true}).click();
  await expect(card.getByRole('button', {name:de.workPause, exact:true})).toBeVisible();
}

test('S01 shared Mac keeps three shifts and two service clocks, and revocation closes the open photo', async ({page, browser}, info) => {
  test.setTimeout(100000);
  const manager = await browser.newPage({baseURL:accessOrigin});
  try {
    await signIn(manager, 'management');
    const list = await manager.request.get('/api/staff-access/operators');
    expect(list.status()).toBe(200);
    const operators = (await list.json()).data.employees as AccessEmployee[];
    const master = operators.find(person => person.id === accessFixture('processing').id)!;
    await data(await accessCommand(manager, 'update-employee', {id:master.id,displayName:master.displayName,locale:master.locale,
      roles:['ProcessingEmployee','Reception'],active:true,expectedVersion:master.version,commandId:randomUUID()}));

    const catalog = await service(manager), taxRule = await tax(manager);
    const rate = await price(manager,catalog.receipt.entityId,taxRule.receipt.entityId);
    const lots: QueueLot[] = [];
    for (let i=0; i<2; i++) {
      const {intake} = await registered(manager,'B2C',[{}]);
      await agree(manager,intake,catalog.receipt.entityId,rate.entityId);
      lots.push((await readQueue(manager,intake.number!)).lots[0]!);
    }
    const [first, second] = lots as [QueueLot,QueueLot];
    // A third pair, belonging to neither master, is readable only with reception access.
    const {intake} = await registered(manager,'B2C',[{}]);
    await signIn(page,'reception');
    await openShift(page);
    await page.goto('/orders/'+intake.id);
    await page.getByTestId('order-composition').getByTestId('asset-number').click();
    await expect(page.getByTestId('asset-record')).toBeVisible();
    const passportUrl = page.url();
    const visit = page.locator('[data-visit]').first();
    await visit.getByRole('button',{name:de.ppOpen}).click();
    await visit.getByRole('button',{name:de.ppAdd,exact:true}).click();
    const form = visit.locator('form');
    const caption = 'TEST S01 Aufnahme';
    await form.getByLabel(de.ppChoose,{exact:true}).setInputFiles('tests/fixtures/passport/first-before.jpg');
    await form.getByLabel(de.ppCaption,{exact:true}).fill(caption);
    await form.getByRole('button',{name:de.ppSave,exact:true}).click();
    await expect(visit.getByRole('img',{name:caption})).toBeVisible();
    const file = {visitId:await visit.getAttribute('data-visit'),photoId:await visit.locator('figure').getAttribute('data-photo'),variant:'display'};

    await switchTo(page,'processing');
    await openShift(page);
    await startLot(page,first);
    const readClock = async (lot:QueueLot) => {
      const history = await data<TreatmentFact[]>(await act(manager,{action:'work-history',lotId:lot.id,lineId:lot.services[0]!.lineId}));
      expect(history.map(f=>f.action)).toEqual(['start']);
      return {performer:history[0]!.performer, start:history[0]!.at};
    };
    const firstClock = await readClock(first);
    await switchTo(page,'processing2');
    await expect(page.getByTestId('visit-gallery')).toHaveCount(0);
    await openShift(page);
    await startLot(page,second);
    const secondClock = await readClock(second);
    expect([firstClock.performer,secondClock.performer]).toEqual(['TEST processing','TEST processing2']);
    const deniedPause = await act(page,{action:'pause',lotId:first.id,lineId:first.services[0]!.lineId,
      assignmentVersion:1,expectedVersion:1,reason:'TEST',commandId:randomUUID()});
    expect([403,409]).toContain(deniedPause.status());
    const team = async () => (await today(manager,true)).team!.map(member=>({id:member.id,state:member.state,start:member.start})).sort((a,b)=>a.id.localeCompare(b.id));
    const shifts = await team();
    expect(shifts.map(s=>s.id)).toEqual(['reception','processing','processing2'].map(name=>accessFixture(name).id).sort());
    expect(shifts.map(s=>s.state)).toEqual(['working','working','working']);

    await switchTo(page,'processing');
    await page.goto('/processing');
    await expect(page.locator('[data-lot-id="'+first.id+'"]').getByRole('button',{name:de.workPause,exact:true})).toBeVisible();
    await page.goto(passportUrl);
    await visit.getByRole('button',{name:de.ppOpen}).click();
    await visit.getByRole('button',{name:de.ppEnlarge}).click();
    const photo = page.getByRole('dialog').getByRole('img',{name:caption});
    await expect(photo).toBeVisible();
    const blobUrl = await photo.getAttribute('src');
    expect(blobUrl).toMatch(/^blob:/);
    for (const variant of ['display','original']) expect((await post(page,'passport','photo',{...file,variant})).status()).toBe(200);
    const session = (await sessionState(page.request)).session!;
    await manager.goto('/settings?tab=staff');
    const row = manager.getByRole('row').filter({has:manager.getByText(master.login,{exact:true})});
    await row.getByRole('button',{name:de.accessEditEmployee}).click();
    const editor = manager.getByRole('dialog');
    await editor.getByRole('checkbox',{name:de.accessRoleReception,exact:true}).uncheck();
    const before = Date.now();
    await editor.getByRole('button',{name:de.accessSaveEmployee}).click();
    await expect(photo).toHaveCount(0,{timeout:2000});
    const hideMs = Date.now()-before;
    await expect(page.getByRole('heading',{name:de.accessLoginTitle,exact:true})).toBeVisible();
    const oldRead = await page.request.post('/api/passport/photo',{headers:{Origin:accessOrigin,'X-CSRF-Token':session.csrfToken},data:file});
    expect(oldRead.status()).toBe(401);
    expect(await page.evaluate(async url => {
      try { return (await fetch(url!)).ok; } catch { return false; }
    },blobUrl)).toBe(false);
    await expect(page).toHaveURL(/\/login$/);
    // WebKit may cancel a protected history traversal when its login redirect wins.
    await page.goBack({waitUntil:'commit'}).catch((error:Error) => {
      if (info.project.name !== 'webkit' || !error.message.includes('Navigation canceled by policy check')) throw error;
    });
    await expect(page.getByRole('heading',{name:de.accessLoginTitle,exact:true})).toBeVisible();
    await page.goto(passportUrl);
    await expect(page.getByRole('heading',{name:de.accessLoginTitle,exact:true})).toBeVisible();
    await expect(page.getByTestId('app-shell')).toHaveCount(0);
    await expect(page.getByTestId('visit-gallery')).toHaveCount(0);
    const employee = accessFixture('processing');
    await page.goto('/login');
    await loginUi(page,employee.login,employee.password);
    await expect(page.getByTestId('app-shell')).toBeVisible();
    for (const variant of ['display','original']) expect((await post(page,'passport','photo',{...file,variant})).status()).toBe(403);
    expect(await readClock(first)).toEqual(firstClock);
    expect(await readClock(second)).toEqual(secondClock);
    expect(await team()).toEqual(shifts);
    await switchTo(page,'reception');
    await page.goto('/shifts');
    await page.getByTestId('shift-clock').getByRole('button',{name:de.shEnd}).click();
    await page.getByRole('dialog').getByRole('button',{name:de.shEnd}).click();
    await expect(page.getByTestId('shift-clock')).toHaveAttribute('data-state','off');
    expect(await team()).toEqual(shifts.filter(member=>member.id!==accessFixture('reception').id));
    for (const lot of lots) {
      const current = (await readQueue(manager,lot.orderNumber)).lots.find(item=>item.id===lot.id)!;
      const clock = current.treatments[lot.services[0]!.lineId]!;
      const expected = lot.id===first.id ? firstClock : secondClock;
      expect(clock).toMatchObject({state:'running',workers:[{name:expected.performer,activeSince:expected.start,closedMs:0}]});
    }
    await writeFile(info.outputPath('s01.json'),JSON.stringify({engine:info.project.name,shifts:shifts.length,
      remainingShifts:2,timers:[firstClock,secondClock],foreignPauseStatus:deniedPause.status(),photoHiddenMs:hideMs,
      revokedSessionHTTP:oldRead.status(),restrictedSessionHTTP:403},null,2)+'\n');
  } finally { await manager.close(); }
});
