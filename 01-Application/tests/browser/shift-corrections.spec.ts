import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { german as de } from '../../src/localization/dictionaries/german';
import { signIn } from '../support/access-browser';
import { russian as ru } from '../../src/localization/dictionaries/russian';
import { berlinWallTime, type CorrectionPage } from '../../src/shifts/corrections-contract';
import { accessOrigin } from '../support/access-browser';
import { takeAtelierBackup, openRestoredAtelier } from '../support/restored-atelier';
import { data, post } from '../support/pricing-browser';
import { clock, today } from '../support/shift-browser';
import type { ShiftView } from '../../src/shifts/shift-contract';

// F74 (owner decision 11.12.2026): a shift is closed by itself at its planned end, a forgotten end is corrected through
// "Corrections". The runner seeds yesterday's 08:00 UTC start; by the first read it is closed automatically.
const yesterday=()=>new Date(Date.now()-86400000).toISOString().slice(0,10);
const onDay=(p:Page,date:string)=>clock(p,{action:'view',date}).then(r=>data<ShiftView>(r));

test('changing the journal day keeps the input focused and the current shift available while the journal loads',async({page})=>{
  await signIn(page,'reception',{navigate:false});
  await page.goto('/shifts');
  const date=page.getByLabel(de.shDate);
  await expect(date).toBeVisible();
  let release!:()=>void;
  const hold=new Promise<void>(resolve=>{release=resolve;});
  await page.route('**/api/shifts/clock',async route=>{
    if(route.request().postDataJSON().date==='2020-01-03')await hold;
    await route.continue().catch(()=>{});
  });
  const sent=page.waitForRequest(r=>r.url().endsWith('/api/shifts/clock')&&r.postDataJSON()?.date==='2020-01-03');
  try {
    await date.focus();await date.fill('2020-01-03');await sent;
    await expect(page.getByTestId('shift-clock')).toBeVisible({timeout:1200});
    await expect(date).toBeFocused();
  }finally{release();}
  await expect(date).toHaveValue('2020-01-03');await expect(date).toBeFocused();
});

test('a stale end confirmation explicitly tells the employee when a second screen has already closed the shift',async({page})=>{
  await signIn(page,'reception',{navigate:false});
  const previous=await today(page);
  await clock(page,{action:'start',expectedVersion:previous.version,commandId:randomUUID()});
  await page.goto('/shifts');
  await page.getByTestId('shift-clock').getByRole('button',{name:de.shEnd}).click();
  const dialog=page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  expect((await clock(page,{action:'end',expectedVersion:previous.version+1,commandId:randomUUID()})).status()).toBe(200);
  await expect(page.getByTestId('shift-clock')).toHaveAttribute('data-state','off',{timeout:10000});
  await dialog.getByRole('button',{name:de.shEnd}).click();
  await expect(page.getByTestId('shift-clock')).toContainText(de.shConflict,{timeout:1500});
  expect((await today(page)).version).toBe(previous.version+2);
});

const panel=(p:Page)=>p.getByTestId('shift-corrections');
async function visit(page:Page,role:string) {
  await signIn(page,role,{navigate:false});await page.goto('/shifts');await expect(panel(page)).toBeVisible();
}
test('an automatically closed end is corrected to the actual departure, preserves the original start and survives a full restored login',async({page,browser},info)=>{
  test.setTimeout(90000);
  const manager=await browser.newPage({baseURL:accessOrigin});
  try {
    await visit(page,'processing');await visit(manager,'management');
    await manager.getByRole('button',{name:de.russianLanguage,exact:true}).click();
    const day=yesterday(),old=await onDay(page,day);expect(old.state).toBe('off');
    const start=old.day.intervals[0]!.from, autoEnd=old.day.intervals.at(-1)!.to, at=start+6*3600000, wall=berlinWallTime(at);
    expect(berlinWallTime(start).slice(0,10)).toBe(day);expect(autoEnd).toBeGreaterThan(at);
    await page.getByLabel(de.shDate).fill(day);
    await panel(page).getByRole('button',{name:new RegExp(de.cxRequest)}).click();
    const editor=page.getByRole('dialog');await editor.getByLabel(de.cxEnd).fill(wall);
    await editor.getByLabel(de.cxReason).fill('TEST früher gegangen');
    await editor.getByRole('button',{name:de.cxCheck}).click();
    await expect(editor.getByRole('table').first()).toContainText('06:00:00');
    // The automatically closed shift lies within one Berlin day: no per-day impact block, unlike the former overnight open shift.
    await expect(editor.getByTestId('correction-day-impact')).toHaveCount(0);
    await editor.screenshot({path:info.outputPath('request-de.png'),animations:'disabled'});
    const ids:string[]=[];
    await page.route('**/api/shifts/corrections',async route=>{
      const body=route.request().postDataJSON();
      if(body.action!=='submit')return route.continue();
      ids.push(body.commandId);
      if(ids.length===1){const r=await route.fetch();expect(r.ok()).toBe(true);await route.abort();}else await route.continue();
    });
    await editor.getByRole('button',{name:de.cxSubmit}).click();await expect(editor).toContainText(de.cxMissingAck);
    await editor.getByRole('button',{name:de.cxRetry}).click();await expect(editor).toHaveCount(0);
    expect(ids).toHaveLength(2);expect(ids[0]).toBe(ids[1]);expect((await today(page)).state).toBe('off');
    await panel(manager).getByRole('button',{name:ru.cxReview}).click({timeout:12000});
    const review=manager.getByRole('dialog');await expect(review).toContainText(ru.cxChange);await expect(review).toContainText('TEST früher gegangen');
    await review.getByText(ru.cxOrigin).click();await expect(review).toContainText(ru.shStart);
    await review.screenshot({path:info.outputPath('review-ru.png'),animations:'disabled'});
    await review.getByLabel(ru.cxNote).fill('TEST Сверено с мастером');
    await review.getByRole('button',{name:ru.cxApprove,exact:true}).click();await expect(review).toHaveCount(0);
    await expect.poll(async()=>(await onDay(page,day)).day.workMs,{timeout:12000}).toBe(6*3600000);
    const corrected=await onDay(page,day);expect(corrected.version).toBe(old.version); // the approved value replaces the end in effect; raw marks stay
    expect(corrected.state).toBe('off');
    await panel(page).getByRole('button',{name:de.cxHistory}).click();
    await panel(page).getByRole('button',{name:de.cxApproved,exact:true}).click();await expect(editor).toContainText('TEST Сверено с мастером');
    await expect(editor.getByRole('button',{name:de.cxApprove,exact:true})).toHaveCount(0);await editor.getByRole('button',{name:de.close}).click();
    expect((await post(page,'shifts','corrections',{action:'list',scope:'team',history:true})).status()).toBe(403);
    const restored=await openRestoredAtelier(browser,takeAtelierBackup());
    try{
      const r=await restored.page();await restored.login(r,'processing');await r.goto('/shifts');
      const list=await restored.read<CorrectionPage>(r,'shifts','corrections',{action:'list',scope:'mine',history:true});
      expect(list.items).toHaveLength(1);expect(list.items[0]).toMatchObject({status:'approved',oldEnd:autoEnd,proposedEnd:at,after:{workMs:6*3600000},reviewer:'TEST management'});
      await r.setViewportSize({width:390,height:844});await r.emulateMedia({reducedMotion:'reduce'});
      await panel(r).getByRole('button',{name:de.cxHistory}).click();await panel(r).getByRole('button',{name:de.cxApproved,exact:true}).click();
      await expect(r.getByRole('dialog')).toContainText(de.cxChange);
      expect(await r.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      const bounds=await r.getByRole('table').first().evaluate(table=>{
        const viewport=table.parentElement!;
        const right=table.querySelector('tbody tr td:last-child')!.getBoundingClientRect().right;
        return {width:viewport.clientWidth,needed:viewport.scrollWidth,visible:right<=viewport.getBoundingClientRect().right+1};
      });
      expect(bounds.needed).toBeLessThanOrEqual(bounds.width+1);expect(bounds.visible).toBe(true);
      await r.getByRole('dialog').screenshot({path:info.outputPath('restored-mobile-de.png'),animations:'disabled'});
    }finally{await restored.close();}
    await writeFile(info.outputPath('correction-path.json'),JSON.stringify({engine:info.project.name,originalEnd:new Date(autoEnd).toISOString(),closedAutomatically:true,start:new Date(start).toISOString(),
      proposedEnd:new Date(at).toISOString(),pendingState:'off',approvedState:corrected.state,approvedHours:corrected.day.workMs/3600000,
      requestRetrySameKey:true,teamForWorker:403,restoredApprovedHistory:true},null,2)+'\n');
  }finally{await manager.close();}
});
test('rejection keeps the automatic end and records the reason, competing reviewer decisions commit just once',async({page,browser},info)=>{
  await visit(page,'admin');const manager=await browser.newPage({baseURL:accessOrigin}),owner=await browser.newPage({baseURL:accessOrigin});
  try {
    await visit(manager,'management');await visit(owner,'owner');
    const day=yesterday(),original=await onDay(page,day);expect(original.state).toBe('off');
    const proposed=original.day.intervals[0]!.from+3600000;
    const first=original.day.shifts[0]!;
    const body={action:'submit',commandId:randomUUID(),reason:'TEST Bitte prüfen',target:{first:first.first,last:first.last,revision:first.revision,date:day,at:proposed}};
    const receipt=await data<{id:number}>(await post(page,'shifts','corrections',body));
    expect((await post(page,'shifts','corrections',{action:'approve',id:receipt.id,note:'',confirmSelf:false,commandId:randomUUID()})).status()).toBe(403);
    await panel(manager).getByText('TEST Bitte prüfen').waitFor({timeout:12000});
    await panel(manager).getByRole('listitem').filter({hasText:'TEST Bitte prüfen'}).getByRole('button').click();
    const dlg=manager.getByRole('dialog');await expect(dlg.getByRole('button',{name:de.cxReject,exact:true})).toBeDisabled();
    await dlg.getByLabel(de.cxNote).fill('TEST Zeit mit Team klären');await dlg.getByRole('button',{name:de.cxReject,exact:true}).click();await expect(dlg).toHaveCount(0);
    const rejected=await onDay(page,day);expect(rejected.state).toBe('off');expect(rejected.version).toBe(original.version);expect(rejected.day.workMs).toBe(original.day.workMs);
    const history=await data<CorrectionPage>(await post(page,'shifts','corrections',{action:'list',scope:'mine',history:true}));
    expect(history.items[0]).toMatchObject({status:'rejected',decisionNote:'TEST Zeit mit Team klären'});
    const again=await data<{id:number}>(await post(page,'shifts','corrections',{...body,commandId:randomUUID()}));
    const responses=await Promise.all([manager,owner].map((p,i)=>post(p,'shifts','corrections',{action:i?'reject':'approve',id:again.id,note:'TEST parallel decision',confirmSelf:false,commandId:randomUUID()})));
    expect(responses.map(r=>r.status()).sort()).toEqual([200,409]);
    const log=await data<CorrectionPage>(await post(page,'shifts','corrections',{action:'list',scope:'mine',history:true}));
    expect(log.items.filter(r=>r.id===again.id)).toHaveLength(1);
    await writeFile(info.outputPath('rejection-race.json'),JSON.stringify({engine:info.project.name,rejectedKeptAutomaticEnd:true,reasonVisible:true,racingDecisions:[200,409],onlyOneDecision:true},null,2)+'\n');
  }finally{await manager.close();await owner.close();}
});
