import {sheetDuration} from '../../src/shifts/timesheet-contract';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { test, expect, type Page } from '@playwright/test';
import { german as de } from '../../src/localization/dictionaries/german';
import { russian as ru } from '../../src/localization/dictionaries/russian';
import { accessOrigin, signIn } from '../support/access-browser';
import { clock, today } from '../support/shift-browser';
import { data, agree, get, price, registered, service, tax } from '../support/pricing-browser';
import { act, readQueue } from '../support/pickup-browser';
import { takeAtelierBackup, openRestoredAtelier } from '../support/restored-atelier';
import type { ShiftView } from '../../src/shifts/shift-contract';

const panel=(page:Page)=>page.getByTestId('shift-clock');
const team=(page:Page)=>page.getByTestId('shift-team');
async function open(page:Page,role:string){await signIn(page,role,{navigate:false});await page.goto('/shifts');await expect(panel(page)).toBeVisible();}
async function closeShift(page:Page) {
  await panel(page).getByRole('button',{name:de.shEnd,exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:de.shEnd,exact:true}).click();
  await expect(panel(page)).toHaveAttribute('data-state','off');
}
test('two people clock in, one breaks, the manager sees both; the dated journal survives a restored dataset',async({page,browser},info)=>{
  test.setTimeout(90000);
  const a=await browser.newPage({baseURL:accessOrigin}),b=await browser.newPage({baseURL:accessOrigin});
  try{
    await open(page,'management');await open(a,'processing');await open(b,'processing2');
    await page.getByRole('button',{name:de.russianLanguage,exact:true}).click();
    await expect(page.getByRole('heading',{name:ru.shTeam})).toBeVisible();
    const baselineA=(await today(a)).version,baselineB=(await today(b)).version;
    await Promise.all([a,b].map(p=>panel(p).getByRole('button',{name:de.shStart}).click()));
    await expect(panel(a)).toHaveAttribute('data-state','working');await expect(panel(b)).toHaveAttribute('data-state','working');
    await expect(team(page).getByText('TEST processing',{exact:true})).toBeVisible({timeout:12000});
    await expect(team(page).getByText('TEST processing2',{exact:true})).toBeVisible();
    await panel(a).getByRole('button',{name:de.shBreak}).click();
    await expect(panel(a)).toHaveAttribute('data-state','onBreak');
    await expect(team(page).getByRole('listitem').filter({hasText:'TEST processing'}).filter({hasText:ru.shPaused})).toHaveCount(1,{timeout:12000});
    await expect(team(a)).toHaveCount(0);await expect(a.getByRole('main')).not.toContainText('TEST processing2');
    expect((await clock(a,{action:'view',team:true})).status()).toBe(403);
    expect((await clock(a,{action:'view',employeeId:'someone-else'})).status()).toBe(400);
    await page.getByRole('main').screenshot({path:info.outputPath('team-ru.png'),animations:'disabled'});
    await a.setViewportSize({width:390,height:844});await a.emulateMedia({reducedMotion:'reduce'});
    await panel(a).screenshot({path:info.outputPath('break-de.png'),animations:'disabled'});
    expect(await a.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
    const restored=await openRestoredAtelier(browser,takeAtelierBackup());
    try{
      const p=await restored.page();await restored.login(p,'processing');await p.goto('/shifts');
      await expect(panel(p)).toHaveAttribute('data-state','onBreak');
      const read=await restored.read<ShiftView>(p,'shifts','clock',{action:'view'});
      expect(read.version).toBe(baselineA+2);expect(read.day.intervals.map(i=>i.state)).toContain('onBreak');
      await panel(p).getByRole('button',{name:de.shResume}).click();await expect(panel(p)).toHaveAttribute('data-state','working');
      expect((await today(a)).state).toBe('onBreak');
    } finally {await restored.close();}
    await closeShift(b);
    await panel(a).getByRole('button',{name:de.shResume}).click();await expect(panel(a)).toHaveAttribute('data-state','working');
    await closeShift(a);
    await expect(team(page).getByText(ru.shNoTeam)).toBeVisible({timeout:12000});
    const av=await today(a),bv=await today(b);
    expect(av.version).toBe(baselineA+4);expect(bv.version).toBe(baselineB+2);
    const intervals=av.day.intervals.slice(-3);expect(intervals.map(i=>i.state)).toEqual(['working','onBreak','working']);
    expect(av.workMs).toBe(intervals[0]!.to-intervals[0]!.from+intervals[2]!.to-intervals[2]!.from);
    expect(av.breakMs).toBe(intervals[1]!.to-intervals[1]!.from);
    await a.setViewportSize({width:1120,height:900});await a.getByRole('main').screenshot({path:info.outputPath('journal-de.png'),animations:'disabled'});
    const field=a.getByLabel(de.shDate);await field.fill('2020-01-01');await expect(a.getByText(de.shNoDay)).toBeVisible();await a.getByRole('button',{name:de.shToday}).click();
    await expect(a.locator('.shift-intervals li')).toHaveCount(av.day.intervals.length);
    await writeFile(info.outputPath('shift-day.json'),JSON.stringify({engine:info.project.name,actors:2,recorded:[av.version-baselineA,bv.version-baselineB],
      day:av.day.date,workerA:{workMs:av.workMs,breakMs:av.breakMs,states:intervals.map(i=>i.state)},workerB:{workMs:bv.workMs,breakMs:bv.breakMs},
      teamAfterEnd:0,restoredState:'onBreak',privateTeamHTTP:403},null,2)+'\n');
  }finally{await a.close();await b.close();}
});
test('independent displays compete for the same start; an unacknowledged break retries the same receipt',async({page,browser},info)=>{
  const second=await browser.newPage({baseURL:accessOrigin});
  try{
    await open(page,'reception');await open(second,'reception');
    const before=await today(page);
    const results=await Promise.all([page,second].map(p=>clock(p,{action:'start',expectedVersion:before.version,commandId:randomUUID()})));
    expect(results.map(r=>r.status()).sort()).toEqual([200,409]);
    await page.reload();await expect(panel(page)).toHaveAttribute('data-state','working');
    const bodies:string[]=[];
    await page.route('**/api/shifts/clock',async route=>{
      const body=route.request().postDataJSON();if(body.action!=='break')return route.continue();
      bodies.push(body.commandId);if(bodies.length===1){const response=await route.fetch();expect(response.ok()).toBe(true);await route.abort();}else await route.continue();
    });
    await panel(page).getByRole('button',{name:de.shBreak}).click();await expect(panel(page)).toContainText(de.shUnknown);
    await panel(page).getByRole('button',{name:de.retry}).click();await expect(panel(page)).toContainText(de.shSaved);
    await expect(panel(page)).toHaveAttribute('data-state','onBreak');
    expect(bodies).toHaveLength(2);expect(bodies[0]).toBe(bodies[1]);
    expect((await today(page)).version).toBe(before.version+2);await closeShift(page);
    const old=await today(page);await page.getByRole('button',{name:de.demoEnable,exact:true}).click();
    await expect(page.getByText(de.shDemo)).toBeVisible();await expect(panel(page)).toHaveCount(0);
    expect((await today(page)).version).toBe(old.version);
    await writeFile(info.outputPath('shift-retry.json'),JSON.stringify({engine:info.project.name,racingStart:[200,409],sameBreakCommand:true,eventsAfterBreak:2,demoDidNotWrite:true},null,2)+'\n');
  }finally{await second.close();}
});
test('a running order cannot enter break or close; starting and resuming require working attendance',async({page,browser},info)=>{
  test.setTimeout(60000);await signIn(page,'management',{navigate:false});
  const worker=await browser.newPage({baseURL:accessOrigin});
  try {
    await open(worker,'processing');const initial=await today(worker);
    const svc=await service(page),taxRow=await tax(page),rate=await price(page,svc.receipt.entityId,taxRow.receipt.entityId);
    const {intake}=await registered(page,'B2C',[{}]);await agree(page,intake,svc.receipt.entityId,rate.entityId);
    const accepted=(await get(page,intake.id)).acceptance;
    const lot=(await readQueue(page,intake.number!)).lots[0]!;
    await data(await act(worker,{action:'claim',lotId:lot.id,commandId:randomUUID(),expectedVersion:0}));
    const work=(action:string,expectedVersion:number)=>act(worker,{action,expectedVersion,lotId:lot.id,lineId:lot.services[0]!.lineId,
      assignmentVersion:1,commandId:randomUUID(),...(action==='pause'?{reason:'TEST Pause'}:{})});
    expect((await (await work('start',0)).json()).error).toBe('SHIFT_REQUIRED');
    await panel(worker).getByRole('button',{name:de.shStart}).click();await expect(panel(worker)).toHaveAttribute('data-state','working');
    await data(await work('start',0));
    await panel(worker).getByRole('button',{name:de.shBreak}).click();await expect(panel(worker)).toContainText(de.shActive);
    const denied=await clock(worker,{action:'end',expectedVersion:initial.version+1,commandId:randomUUID()});expect((await denied.json()).error).toBe('ACTIVE_SERVICE');
    expect((await today(worker)).version).toBe(initial.version+1);
    const cleaning=panel(worker).getByRole('button',{name:de.gwCleaning,exact:true});
    await cleaning.click();await expect(panel(worker)).toContainText(de.shActive);
    await data(await work('pause',1));
    await cleaning.click();await expect(cleaning).toHaveAttribute('aria-pressed','true');
    const begin=(await today(worker)).general;
    await worker.reload();await expect(cleaning).toHaveAttribute('aria-pressed','true');
    expect((await (await work('resume',2)).json()).error).toBe('GENERAL_ACTIVE');
    await panel(worker).getByRole('button',{name:de.shBreak}).click();await expect(panel(worker)).toHaveAttribute('data-state','onBreak');
    expect((await (await work('resume',2)).json()).error).toBe('SHIFT_REQUIRED');
    await panel(worker).getByRole('button',{name:de.shResume}).click();await expect(panel(worker)).toHaveAttribute('data-state','working');
    const stopped=(await today(worker)).general;expect(stopped.category).toBeNull();
    const cleanMs=stopped.at-begin.at;
    expect(cleanMs).toBeGreaterThan(0);
    await panel(worker).getByRole('button',{name:de.gwPreparation}).click();
    await expect(panel(worker).getByRole('button',{name:de.gwPreparation})).toHaveAttribute('aria-pressed','true');
    await panel(worker).getByRole('button',{name:de.gwStop}).click();
    await expect(panel(worker).getByRole('button',{name:de.gwStop})).toHaveCount(0);
    await data(await work('resume',2));await data(await work('finish',3));await closeShift(worker);
    const treatment=(await readQueue(page,intake.number!)).lots[0]!.treatments[lot.services[0]!.lineId]!;
    const worked=treatment.workers[0]!.closedMs,fromJournal=(await today(worker)).day;
    expect(worked).toBeGreaterThan(0);
    expect(fromJournal.orderMs-initial.day.orderMs).toBe(worked);
    expect(fromJournal.workMs).toBeGreaterThan(fromJournal.orderMs);
    await expect(worker.getByTestId('shift-day-breakdown').getByText(de.shOrderTime)).toBeVisible();
    expect(fromJournal.general.find(row=>row.category==='cleaning')?.ms).toBe(cleanMs);
    const generalMs=fromJournal.general.reduce((sum,row)=>sum+row.ms,0);
    await expect(worker.getByTestId('shift-day-breakdown').locator('dd')).toHaveText([
      sheetDuration(fromJournal.orderMs,false),...fromJournal.general.map(row=>sheetDuration(row.ms,false)),
      sheetDuration(fromJournal.workMs-fromJournal.orderMs-generalMs,false)]);
    await page.goto('/shifts');await expect(page.getByTestId('general-team')).toContainText(de.gwCleaning);
    expect((await today(worker)).generalTeam).toBeNull();
    const restored=await openRestoredAtelier(browser,takeAtelierBackup());
    try {
      const viewer=await restored.page();await restored.login(viewer,'processing');
      const recovered=await restored.read<ShiftView>(viewer,'shifts','clock',{action:'view'});
      expect(recovered.day.general).toEqual(fromJournal.general);
    } finally {await restored.close();}
    expect((await get(page,intake.id)).acceptance).toEqual(accepted);
    await writeFile(info.outputPath('service-boundary.json'),JSON.stringify({engine:info.project.name,firstStartOffShift:'SHIFT_REQUIRED',
      breakOrEndWhileTreating:'ACTIVE_SERVICE',resumeOnBreak:'SHIFT_REQUIRED',serviceFinished:true,acceptedPriceUnchanged:true},null,2)+'\n');
  } finally {await worker.close();}
});
