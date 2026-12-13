import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test,expect,type Page } from '@playwright/test';
import { german as de } from '../../src/localization/dictionaries/german';
import { russian as ru } from '../../src/localization/dictionaries/russian';
import { berlinWallTime, type CorrectionPage } from '../../src/shifts/corrections-contract';
import type { ShiftView } from '../../src/shifts/shift-contract';
import { accessOrigin,signIn } from '../support/access-browser';
import { act,readQueue } from '../support/pickup-browser';
import { data,post,registered,service,tax,price,agree } from '../support/pricing-browser';
import { clock,today } from '../support/shift-browser';
import { openRestoredAtelier,takeAtelierBackup } from '../support/restored-atelier';

const panel=(p:Page)=>p.getByTestId('shift-corrections');
// The suite runs on a shifted, running test clock (see amendment-order.ts): pages and the form times follow the server's time.
const offset=Number(readFileSync(path.join(process.env.RS_DATA_ROOT!,'workday-time'),'utf8').slice(7));
const serverNow=()=>Date.now()+offset;
const studioClock=(p:Page)=>p.clock.install({time:serverNow()});
test('approved arrival and a missed break preserve twenty minutes on an actual order in the UI, across decisions and restore',async({page,browser},info)=>{
  test.setTimeout(100000);
  const leader=await browser.newPage({baseURL:accessOrigin});
  const hour=3600000,minute=60000;
  await studioClock(page);await studioClock(leader);
  try {
    await signIn(page,'processing',{navigate:false});await page.goto('/shifts');
    await signIn(leader,'management',{navigate:false});await leader.goto('/shifts');
    await leader.getByRole('button',{name:de.russianLanguage,exact:true}).click();
    const before=await today(page),start=before.start!,day=berlinWallTime(start).slice(0,10);
    await page.getByLabel(de.shDate).fill(day);
    const edit=page.getByRole('dialog'),review=leader.getByRole('dialog');
    const begin=async(mode:string)=>{await panel(page).getByRole('button',{name:new RegExp(de.amCorrect)}).click();await edit.getByLabel(de.amType).selectOption(mode);};
    const check=async()=>edit.getByRole('button',{name:de.cxCheck}).click();
    const send=async()=>{await edit.getByRole('button',{name:de.cxSubmit}).click();await expect(edit).toHaveCount(0);};
    const openRequest=async(reason:string)=>{await panel(leader).getByRole('listitem').filter({hasText:reason}).getByRole('button').click({timeout:12000});};
    const dayView=async()=>data<ShiftView>(await clock(page,{action:'view',date:day}));
    const cases=async()=>data<CorrectionPage>(await post(page,'shifts','corrections',{action:'list',scope:'mine',history:false}));

    await begin('add');
    await edit.getByLabel(de.amFrom,{exact:true}).fill(berlinWallTime(start+70*minute));
    await edit.getByLabel(de.amTo,{exact:true}).fill(berlinWallTime(start+90*minute));
    await edit.getByLabel(de.cxReason).fill('TEST Mittagspause');
    await check();await expect(edit.getByRole('alert')).toContainText(de.amBlocked);
    await expect(edit.getByRole('button',{name:de.cxSubmit})).toHaveCount(0);
    expect((await cases()).items).toHaveLength(0);
    await edit.screenshot({path:info.outputPath('overlap-de.png'),animations:'disabled'});
    await edit.getByLabel(de.amFrom,{exact:true}).fill(berlinWallTime(start+80*minute));
    await edit.getByLabel(de.amTo,{exact:true}).fill(berlinWallTime(start+110*minute));await check();
    await expect(edit.getByRole('table').first()).toContainText('07:30:00');await send();
    expect((await dayView()).day.breakMs).toBe(0);
    const request=(await cases()).items[0]!;
    expect((await post(page,'shifts','corrections',{action:'approve',id:request.id,confirmSelf:false,note:'',commandId:randomUUID()})).status()).toBe(403);
    await openRequest('TEST Mittagspause');await expect(review).toContainText(ru.amNewMarks);
    await review.screenshot({path:info.outputPath('break-review-ru.png'),animations:'disabled'});
    await review.getByRole('button',{name:ru.cxApprove,exact:true}).click();await expect(review).toHaveCount(0);
    expect((await dayView()).day).toMatchObject({workMs:7.5*hour,breakMs:30*minute});

    await page.reload();await page.getByLabel(de.shDate).fill(day);await begin('arrival');
    await edit.getByLabel(de.amArrived).fill(berlinWallTime(start+70*minute));await edit.getByLabel(de.cxReason).fill('TEST frühere Ankunft');
    await check();await expect(edit.getByRole('alert')).toContainText(de.amBlocked);
    await edit.getByLabel(de.amArrived).fill(berlinWallTime(start-15*minute));await check();await send();
    await openRequest('TEST frühere Ankunft');await review.getByRole('button',{name:ru.cxApprove,exact:true}).click();await expect(review).toHaveCount(0);
    expect((await dayView()).day).toMatchObject({workMs:7.75*hour,breakMs:30*minute});

    await page.reload();await page.getByLabel(de.shDate).fill(day);await begin('edit');
    await edit.getByLabel(de.amFrom,{exact:true}).fill(berlinWallTime(start+75*minute));
    await edit.getByLabel(de.cxReason).fill('TEST Grenze korrigiert');await check();await expect(edit.getByRole('alert')).toContainText(de.amBlocked);
    await edit.getByLabel(de.amFrom,{exact:true}).fill(berlinWallTime(start+85*minute));await check();await send();
    await openRequest('TEST Grenze korrigiert');await review.getByRole('button',{name:ru.cxApprove,exact:true}).click();await expect(review).toHaveCount(0);
    const final=await dayView();expect(final.day).toMatchObject({workMs:470*minute,breakMs:25*minute});
    await page.reload();await page.getByLabel(de.shDate).fill(day);await begin('remove');await edit.getByLabel(de.cxReason).fill('TEST Entfernen prüfen');await check();await send();
    await openRequest('TEST Entfernen prüfen');await review.getByLabel(ru.cxNote).fill('TEST Перерыв действительно был');
    await review.getByRole('button',{name:ru.cxReject,exact:true}).click();await expect(review).toHaveCount(0);
    expect((await dayView()).day.breakMs).toBe(25*minute);
    const restored=await openRestoredAtelier(browser,takeAtelierBackup());
    try{const p=await restored.page();await restored.login(p,'processing');
      const saved=await restored.read<ShiftView>(p,'shifts','clock',{action:'view',date:day});
      expect(saved.day).toEqual(final.day);
      const history=await restored.read<CorrectionPage>(p,'shifts','corrections',{action:'list',scope:'mine',history:true});
      expect(history.items.map(r=>r.status)).toEqual(['rejected','approved','approved','approved']);
    }finally{await restored.close();}
    await writeFile(info.outputPath('attendance.json'),JSON.stringify({engine:info.project.name,service:['10:00','10:20'],
      blockedBreak:['10:10','10:30'],allowedBreakOnBoundary:['10:20','10:50'],approvedArrival:'08:45',finalBreak:['10:25','10:50'],
      workMinutes:final.day.workMs/minute,breakMinutes:final.day.breakMs/minute,workerApprovalHTTP:403,rejectedRemovalKeptBreak:true,restored:true},null,2)+'\n');
  }finally{await leader.close();}
});

test('the manager cannot approve a continuing break when the worker has started a real service since submission',async({page,browser},info)=>{
  test.setTimeout(70000);
  const worker=await browser.newPage({baseURL:accessOrigin});
  await studioClock(page);await studioClock(worker);
  try{
    await signIn(page,'management',{navigate:false});await page.goto('/shifts');await signIn(worker,'processing2',{navigate:false});await worker.goto('/shifts');
    const {intake}=await registered(page,'B2C',[{}]),s=await service(page),t=await tax(page),p=await price(page,s.receipt.entityId,t.receipt.entityId);
    await agree(page,intake,s.receipt.entityId,p.entityId);
    const lot=(await readQueue(page,intake.number!)).lots[0]!;
    await data(await act(worker,{action:'claim',lotId:lot.id,expectedVersion:0,commandId:randomUUID()}));
    const work=(action:string,v:number)=>act(worker,{action,expectedVersion:v,lotId:lot.id,lineId:lot.services[0]!.lineId,assignmentVersion:1,commandId:randomUUID()});
    await panel(worker).getByRole('button',{name:new RegExp(de.amCorrect)}).click();const form=worker.getByRole('dialog');
    await form.getByLabel(de.amType).selectOption('add');await form.getByLabel(de.amFrom,{exact:true}).fill(berlinWallTime(serverNow()-2*60000));
    await form.getByLabel(de.amOpen).check();await form.getByLabel(de.cxReason).fill('TEST Offene Pause mit Zwischenarbeit');
    await form.getByRole('button',{name:de.cxCheck}).click();await form.getByRole('button',{name:de.cxSubmit}).click();await expect(form).toHaveCount(0);
    const row=panel(page).getByRole('listitem').filter({hasText:'TEST Offene Pause mit Zwischenarbeit'});await row.getByRole('button').click({timeout:12000});
    const dialog=page.getByRole('dialog');await expect(dialog).toContainText(de.amNewBreak);
    await data(await work('start',0));await dialog.getByRole('button',{name:de.cxApprove,exact:true}).click();
    await expect(dialog).toContainText(de.amBlocked);expect((await today(worker)).state).toBe('working');
    const pending=await data<CorrectionPage>(await post(worker,'shifts','corrections',{action:'list',scope:'mine',history:false}));
    expect(pending.items).toHaveLength(1);
    await data(await work('finish',1));await dialog.getByRole('button',{name:de.cxApprove,exact:true}).click();
    await expect(dialog).toContainText(de.amBlocked);
    await dialog.getByLabel(de.cxNote).fill('TEST Auftrag in Bearbeitung');await dialog.getByRole('button',{name:de.cxReject,exact:true}).click();
    await expect(dialog).toHaveCount(0);expect((await today(worker)).day.breakMs).toBe(0);
    await writeFile(info.outputPath('revalidation.json'),JSON.stringify({engine:info.project.name,pendingRequestBeforeWork:true,serviceStartedAfterSubmission:true,
      reviewBlockedWhileRunning:true,reviewBlockedAfterActualWork:true,persistedPauseMs:0,managerRejected:true},null,2)+'\n');
  }finally{await worker.close();}
});
