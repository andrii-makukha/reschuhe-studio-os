import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {accessOrigin,signIn} from '../support/access-browser';
import {data,service,tax,price,registered,agree} from '../support/pricing-browser';
import {act,readQueue} from '../support/pickup-browser';
import {startTestShift,today,clock} from '../support/shift-browser';
import {openRestoredAtelier,takeAtelierBackup} from '../support/restored-atelier';
import type {QueuePage,QueueLot} from '../../src/processing/queue-contract';
import {german as de} from '../../src/localization/dictionaries/german';

test('one master dries 22 pairs, works on 8 and releases the exclusive place explicitly',async({page,browser},info)=>{
  test.setTimeout(110000);
  await signIn(page,'management',{navigate:false});
  const svc=await service(page),rule=await tax(page),rate=await price(page,svc.receipt.entityId,rule.receipt.entityId,{kind:'B2B'});
  const {intake}=await registered(page,'B2B',[{mode:'group',quantity:30,category:'TEST Sportschuhe',material:'Leder'}]);
  await agree(page,intake,svc.receipt.entityId,rate.entityId);
  const number=intake.number!,root=(await readQueue(page,number)).lots[0]!;
  await data(await act(page,{action:'split',lotId:root.id,expectedVersion:0,commandId:randomUUID(),first:22,second:8}));
  await page.goto('/inventory');
  await page.getByRole('button',{name:'Trocknung',exact:true}).click();

  await page.getByLabel(de.dryName).fill('TEST A');
  await page.getByLabel(de.dryCapacity).fill('22');
  await page.getByRole('button',{name:de.dryAdd}).click();
  await expect.poll(async()=>(await readQueue(page,number)).dryingPlaces?.length).toBe(2);
  const board=await readQueue(page,number),place=board.dryingPlaces!.find(p=>p.name==='TEST A')!;
  const large=board.lots.find(l=>l.quantity===22)!,small=board.lots.find(l=>l.quantity===8)!;
  const worker=await browser.newPage({baseURL:accessOrigin});
  try {
    await signIn(worker,'processing',{navigate:false});await startTestShift(worker);
    expect((await act(worker,{action:'dry-place-create',commandId:randomUUID(),name:'TEST B',capacity:30})).status()).toBe(403);
    for (const lot of [large,small]) await data(await act(worker,{action:'claim',lotId:lot.id,commandId:randomUUID(),expectedVersion:0}));
    const baseline=await today(worker);
    const card=(lot:QueueLot)=>worker.locator('[data-lot-id="'+lot.id+'"]');
    const work=(lot:QueueLot,action:string,version:number)=>act(worker,{action,lotId:lot.id,lineId:lot.services[0]!.lineId,expectedVersion:version,assignmentVersion:1,commandId:randomUUID()});
    const dry=(lot:QueueLot,action:string,version:number)=>({action,lotId:lot.id,assignmentVersion:1,expectedVersion:version,commandId:randomUUID(),placeId:place.id});
    await worker.goto('/processing');
    await card(large).locator('.dry-lot summary').click();
    await card(large).getByRole('button',{name:de.dryStart,exact:true}).click();
    await expect(card(large).getByRole('button',{name:de.dryEnd})).toBeVisible();
    await expect(card(large).getByRole('button',{name:de.workStart})).toBeDisabled();
    expect((await (await work(large,'start',0)).json()).error).toBe('DRYING_ACTIVE');
    expect((await (await act(worker,dry(small,'dry-start',0))).json()).error).toBe('DRY_PLACE_BUSY');
    // Attendance can pause while the physical slot stays occupied.
    await data(await clock(worker,{action:'break',expectedVersion:baseline.version,commandId:randomUUID()}));
    const paused=await today(worker);
    expect(paused.day.orderMs).toBe(baseline.day.orderMs);
    expect((await readQueue(worker,number)).dryingPlaces!.find(p=>p.id===place.id)!.busy).toBe(true);
    await data(await clock(worker,{action:'resume',expectedVersion:paused.version,commandId:randomUUID()}));
    await card(small).getByRole('button',{name:de.workStart,exact:true}).click();
    await expect(card(small).getByRole('button',{name:de.workFinish})).toBeVisible();
    await worker.reload();await expect(card(large).getByRole('button',{name:de.dryEnd})).toBeVisible();
    const backup=await openRestoredAtelier(browser,takeAtelierBackup());
    try {
      const viewer=await backup.page();await backup.login(viewer,'processing');
      const restored=await backup.read<QueuePage>(viewer,'processing','queue',{query:number});
      expect(restored.dryingPlaces!.find(p=>p.id===place.id)).toMatchObject({busy:true,id:place.id});
      expect(restored.lots.find(l=>l.id===large.id)!.drying).toMatchObject({placeId:place.id,ended:null});
    } finally {await backup.close();}
    await card(small).getByRole('button',{name:de.workFinish,exact:true}).click();
    await worker.getByRole('dialog').getByRole('button',{name:de.qConfirm}).click();
    await expect.poll(async()=>(await readQueue(worker,number)).lots.find(l=>l.id===small.id)!.treatments[small.services[0]!.lineId]!.state).toBe('finished');
    expect((await readQueue(worker,number)).dryingPlaces!.find(p=>p.id===place.id)!.busy).toBe(true);
    const released=worker.waitForRequest(r=>r.url().endsWith('/api/processing/actions')&&r.postDataJSON()?.action==='dry-end');
    await card(large).getByRole('button',{name:de.dryEnd}).click();
    await expect(card(large)).toContainText(de.dryFinished);
    await data(await act(worker,(await released).postDataJSON()));
    const after=await readQueue(worker,number),drying=after.lots.find(l=>l.id===large.id)!.drying!;
    const cycleMs=drying.ended!-drying.started;
    const workMs=after.lots.find(l=>l.id===small.id)!.treatments[small.services[0]!.lineId]!.workers[0]!.closedMs;
    expect(after.dryingPlaces!.find(p=>p.id===place.id)!.busy).toBe(false);
    expect(after.lots.find(l=>l.id===large.id)!.treatments).toEqual({});
    expect(workMs).toBeGreaterThan(0);expect(cycleMs).toBeGreaterThan(workMs);
    const journal=await today(worker);expect(journal.day.orderMs-baseline.day.orderMs).toBe(workMs);
    expect(journal.day.general).toEqual(baseline.day.general);
    // Competing reservations of the now-free slot use separate HTTP requests.
    const results=await Promise.all([act(worker,dry(large,'dry-start',2)),act(worker,dry(small,'dry-start',0))]);
    expect(results.map(r=>r.status()).sort()).toEqual([200,409]);
    const next=await readQueue(worker,number);
    const occupant=next.lots.filter(l=>l.drying?.ended===null);
    expect(occupant).toHaveLength(1);await data(await act(worker,dry(occupant[0]!,'dry-end',occupant[0]!.drying!.version)));
    await writeFile(info.outputPath('drying-evidence.json'),JSON.stringify({engine:info.project.name,dryingPairs:22,workedPairs:8,
      dryingMs:cycleMs,manualMs:workMs,orderJournalDeltaMs:journal.day.orderMs-baseline.day.orderMs,
      occupiedAcrossBreak:true,occupiedAfterRestore:true,concurrentStatus:[200,409]},null,2)+'\n');
  } finally {await worker.close();}
});

test('Bieffe Dry Box holds one batch of up to twelve pairs until release',async({page,browser},info)=>{
  await signIn(page,'management',{navigate:false});
  const svc=await service(page),rule=await tax(page),rate=await price(page,svc.receipt.entityId,rule.receipt.entityId,{kind:'B2B'});
  const {intake}=await registered(page,'B2B',[{mode:'group',quantity:25,category:'TEST Dry Box'}]);
  await agree(page,intake,svc.receipt.entityId,rate.entityId);
  const number=intake.number!,root=(await readQueue(page,number)).lots[0]!;
  await data(await act(page,{action:'split',lotId:root.id,expectedVersion:0,commandId:randomUUID(),first:12,second:13}));
  const worker=await browser.newPage({baseURL:accessOrigin});
  try{
    await signIn(worker,'processing',{navigate:false});await startTestShift(worker);
    const board=await readQueue(page,number),box=board.dryingPlaces!.find(p=>p.name==='Bieffe Dry Box')!;
    expect(box).toMatchObject({capacity:12,busy:false});
    for(const lot of board.lots)await data(await act(worker,{action:'claim',lotId:lot.id,commandId:randomUUID(),expectedVersion:0}));
    const dry=(pairs:number,action:string,version:number)=>act(worker,{action,placeId:box.id,expectedVersion:version,assignmentVersion:1,
      lotId:board.lots.find(l=>l.quantity===pairs)!.id,commandId:randomUUID()});
    expect((await (await dry(13,'dry-start',0)).json()).error).toBe('INVALID_TARGET');
    await data(await dry(12,'dry-start',0));
    await worker.goto('/inventory');await worker.getByRole('button',{name:'Trocknung',exact:true}).click();
    await expect(worker.locator('.dry-places li').filter({hasText:'Bieffe Dry Box'})).toContainText(de.dryOccupied);
    await data(await dry(12,'dry-end',1));
    await expect(worker.locator('.dry-places li').filter({hasText:'Bieffe Dry Box'})).toContainText(de.dryFree,{timeout:10000});
    await writeFile(info.outputPath('dry-box.json'),JSON.stringify({engine:info.project.name,capacity:12,thirteenRejected:true,twelveAccepted:true,occupiedUntilReleased:true})+'\n');
  }finally{await worker.close();}
});
