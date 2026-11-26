import {test,expect,type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {writeFile,rename} from 'node:fs/promises';
import path from 'node:path';
import {accessFixture,accessOrigin,signIn,sessionState} from '../support/access-browser';
import {act,readBoard,readQueue} from '../support/pickup-browser';
import {agree,data,price,registered,service,tax} from '../support/pricing-browser';
import {startTestShift} from '../support/shift-browser';
import {openRestoredAtelier,takeAtelierBackup} from '../support/restored-atelier';
import type {OrderCost,OverheadPolicy,WorkerRate} from '../../src/costing/contract';
import type {QueueLot} from '../../src/processing/queue-contract';

const perform=(page:Page,input:Record<string,unknown>)=>act(page,{commandId:randomUUID(),...input}).then(r=>data(r));
const lookup=(page:Page,orderId:string)=>act(page,{action:'cost-order',orderId}).then(r=>data<OrderCost>(r));
async function protectOrder(manager:Page,worker:Page,quantity:number){
  const {intake}=await registered(manager,'B2B',[{mode:'group',quantity,category:'TEST Schuhe'}]);
  const svc=await service(manager,{nameDe:'Imprägnierung',nameRu:'Защита'}),vat=await tax(manager);
  const rate=await price(manager,svc.receipt.entityId,vat.receipt.entityId,{kind:'B2B'});
  await agree(manager,intake,svc.receipt.entityId,rate.entityId);
  const lot=(await readQueue(manager,intake.number!)).lots[0]!;
  await startTestShift(worker);
  await perform(worker,{action:'claim',lotId:lot.id,expectedVersion:0});
  return {orderId:intake.id,number:intake.number!,lot,lineId:lot.services[0]!.lineId};
}
async function quality(page:Page,order:{number:string;lot:QueueLot},action:string,detail?:object){
  const lot=(await readQueue(page,order.number)).lots.find(l=>l.id===order.lot.id)!;
  await perform(page,{action,lotId:lot.id,assignmentVersion:lot.version,expectedVersion:lot.quality.version,scopeKey:lot.quality.scopeKey,...(detail?{detail}:{})});
}

async function setStudioTime(file:string,at:number,manager:Page,worker:Page,workerRole:string){
  await writeFile(file+'.new',String(at),{mode:0o600});
  await rename(file+'.new',file);
  for(const [p,role] of [[manager,'management'],[worker,workerRole]] as const){
    await p.clock.setFixedTime(at);
    if(!(await sessionState(p.request)).session)await signIn(p,role,{navigate:false});
  }
}

test('eight pairs retain separate original and rework costs after issue, a higher hourly rate, a dearer bottle and restore',async({page:manager,browser},info)=>{
  test.setTimeout(145000);
  const worker=await browser.newPage({baseURL:accessOrigin}),workerId=accessFixture('processing').id;
  const clockfile=path.join(process.env.RS_DATA_ROOT!,'workday-time'),base=Date.now()+7*60000;
  const advance=(minutes:number)=>setStudioTime(clockfile,base+minutes*60000,manager,worker,'processing');
  async function setRate(raw:string,cents:number){
    await manager.goto('/finance');await manager.getByText('Interne Stundensätze',{exact:true}).click();
    await manager.getByLabel('Mitarbeitende',{exact:true}).selectOption(workerId);
    await manager.getByLabel('Neuer Satz (€/Stunde)').fill(raw);
    await manager.getByRole('button',{name:'Satz speichern'}).click();
    await expect(manager.locator('.cost-rate-form')).toContainText(raw+' €');
    const workers=await data<WorkerRate[]>(await act(manager,{action:'cost-workers'}));
    expect(workers.find(s=>s.id===workerId)?.cents).toBe(cents);
    await expect(manager.getByTestId('rate-coverage')).toContainText(workers.filter(w=>w.cents!==null).length+' / '+workers.length);
  }
  async function setOverhead(budget: string, expectedHourlyRate: string) {
    await manager.goto('/finance');
    const section=manager.locator('details').filter({has:manager.locator('summary',{hasText:'Gemeinkosten verteilen'})});
    await section.locator('summary').click();
    await section.getByLabel('Monatliches Gemeinkostenbudget (€ netto)').fill(budget);
    await section.getByLabel('Geplante produktive Stunden pro Monat').fill('150');
    await expect(section.locator('output')).toContainText(expectedHourlyRate);
    await section.getByRole('button',{name:'Verteilung festlegen'}).click();
    await expect(section.locator('.cost-policy-current')).toContainText(expectedHourlyRate);
    await expect(manager.getByTestId('overhead-coverage')).toContainText(expectedHourlyRate);
  }
  try{
    await advance(-5);await setRate('24,00',2400);
    const order=await protectOrder(manager,worker,8);
    const beforePolicy=await protectOrder(manager,worker,1);
    const otherLot={lotId:beforePolicy.lot.id,lineId:beforePolicy.lineId,assignmentVersion:1};
    await perform(worker,{...otherLot,action:'start',expectedVersion:0});
    await advance(0);await perform(worker,{...otherLot,action:'finish',expectedVersion:1});
    await setOverhead('1800','12,00');
    await manager.goto('/orders/'+beforePolicy.orderId);
    await expect(manager.getByTestId('order-cost')).toContainText('Arbeitszeit ohne festgelegte Verteilung');
    expect(await lookup(manager,beforePolicy.orderId)).toMatchObject({totalCents:200,overheadCents:null,fullCents:null,
      lines:[{workMs:300000,missingOverheadMs:300000,overheadShares:[]}]});
    const materialId=randomUUID();
    await data(await act(manager,{action:'material-create',commandId:materialId,name:'TEST Schutz F28',productCode:null,bottleMl:500}));
    const receive=(expectedVersion:number,cents:number)=>perform(manager,{action:'material-receive',materialId,expectedVersion,bottles:1,cents});
    await receive(0,1250);
    const use=(expectedVersion:number,amount:number,qualityVersion:number)=>perform(worker,{action:'material-use',materialId,expectedVersion,
      lotId:order.lot.id,lineId:order.lineId,assignmentVersion:1,amount,qualityVersion});
    const timer=(action:string,expectedVersion:number)=>perform(worker,{action,lotId:order.lot.id,lineId:order.lineId,
      assignmentVersion:1,expectedVersion,...(action==='pause'?{reason:'TEST Wartezeit'}:{})});
    await timer('start',0);await use(1,4800,0);
    await advance(20);await timer('pause',1);
    await advance(27);await timer('resume',2);
    await advance(47);await timer('finish',3);
    await quality(worker,order,'qc-submit');await quality(manager,order,'qc-return',{lines:[order.lineId],reason:'TEST Schutz ungleichmäßig',instruction:'TEST Schutz erneuern'});
    await timer('start',4);await use(2,800,2);
    await advance(57);await timer('finish',5);await quality(worker,order,'qc-submit');await quality(manager,order,'qc-pass');
    expect((await lookup(manager,order.orderId)).closedAt).toBeNull();
    const ticket=(await readBoard(manager,order.orderId)).lots[0]!;
    await perform(manager,{action:'pickup-issue',orderId:order.orderId,tag:ticket.tag,expectedVersion:ticket.placementVersion,qualityVersion:ticket.qualityVersion,
      recipient:'TEST Abholung',verified:true});
    const original=await lookup(manager,order.orderId);
    expect(original).toMatchObject({closedAt:base+57*60000,initialCents:1720,reworkCents:420,totalCents:2140,overheadCents:1000,fullCents:3140,legacyDirectOnly:false,
      lines:[{nameRu:'Защита',rework:false,quantity:8,workMs:2400000,volume:4800,laborCents:1600,materialCents:120,totalCents:1720,overheadCents:800,fullCents:2520,
        overheadShares:[{budgetCents:180000,capacityHundredths:15000,workMs:2400000,cents:800}]},
             {nameRu:'Защита',rework:true,quantity:8,workMs:600000,volume:800,laborCents:400,materialCents:20,totalCents:420,overheadCents:200,fullCents:620,
        overheadShares:[{budgetCents:180000,capacityHundredths:15000,workMs:600000,cents:200}]}]});
    await advance(58);await setRate('36,00',3600);await receive(3,2500);await setOverhead('2700','18,00');
    const purchases=await data<{cents:number|null}[]>(await act(manager,{action:'stock-history',materialId}));
    expect(purchases.filter(p=>p.cents!==null).map(p=>p.cents)).toEqual([2500,1250]);
    await manager.reload();await manager.getByLabel('Auftragsnummer suchen').fill(order.number);
    await manager.getByRole('button',{name:order.number,exact:true}).click();
    const panel=manager.getByTestId('order-cost');
    await expect(panel).toContainText('Nach vollständiger Ausgabe');await expect(panel).toContainText('21,40');
    await expect(panel.getByRole('row').nth(1)).toContainText('17,20');await expect(panel.getByRole('row').nth(2)).toContainText('4,20');
    await expect(panel.getByRole('row').nth(1).getByRole('cell').last()).toHaveText(/25,20/);
    await expect(panel.getByRole('row').nth(2).getByRole('cell').last()).toHaveText(/6,20/);
    await expect(panel.locator('.cost-totals')).toContainText('31,40');
    await manager.getByRole('button',{name:'Русский',exact:true}).click();
    await expect(panel).toContainText('Защита');await expect(panel).toContainText('8 пар');await expect(panel).toContainText('Доработка');
    await expect(panel.getByRole('columnheader',{name:'Полная себестоимость'})).toBeVisible();
    await expect(panel.getByRole('row').nth(1)).toContainText('8,00');
    await expect(panel.getByRole('row').nth(2)).toContainText('2,00');
    await panel.getByText('Труд, материалы и основание распределения',{exact:true}).click();
    await expect(panel.getByRole('row').last()).toContainText('10 мин × 12 €/ч');
    await expect(panel.getByRole('row').last()).toContainText('8 мл');
    await panel.screenshot({path:info.outputPath('order-cost.png')});
    await manager.getByRole('button',{name:'Deutsch',exact:true}).click();
    await manager.getByRole('link',{name:'Auftragskarte öffnen'}).click();await expect(panel).toContainText('21,40');await expect(panel).toContainText('31,40');
    expect(await lookup(manager,order.orderId)).toEqual(original);
    for(const role of ['processing','reception','admin']){
      const viewer=role==='processing'?worker:await browser.newPage({baseURL:accessOrigin});
      try{
        if(viewer!==worker)await signIn(viewer,role,{navigate:false});
        for(const input of [{action:'cost-order',orderId:order.orderId},{action:'cost-workers'},
          {action:'cost-rate',commandId:randomUUID(),workerId,cents:9999,expectedVersion:2},
          {action:'cost-overhead'},{action:'cost-set-overhead',commandId:randomUUID(),budgetCents:1,capacityHundredths:100,expectedVersion:2}]){
          expect((await act(viewer,input)).status()).toBe(403);
        }
      }finally{if(viewer!==worker)await viewer.close();}
    }
    const restored=await openRestoredAtelier(browser,takeAtelierBackup());
    try{
      const p=await restored.page();await restored.login(p,'management');
      expect(await restored.read<OrderCost>(p,'processing','actions',{action:'cost-order',orderId:order.orderId})).toEqual(original);
    }finally{await restored.close();}
    await writeFile(info.outputPath('cost-proof.json'),JSON.stringify({engine:info.project.name,browser:browser.version(),pairs:8,unbilledPauseMinutes:7,
      before:original,afterRateAndPurchase:await lookup(manager,order.orderId),ratesCents:[2400,3600],bottlePricesCents:[1250,2500],monthlyBudgetsCents:[180000,270000],monthlyPlannedHours:150,missingPolicyProbe:{workMinutes:5,directCents:200,fullCents:null},restoreMatched:true},null,2)+'\n');
  }finally{await worker.close();}
});
test('unknown historical inputs stay visible and FIFO consumes the actual price layers across two deliveries',async({page:manager,browser})=>{
  const worker=await browser.newPage({baseURL:accessOrigin});
  const file=path.join(process.env.RS_DATA_ROOT!,'workday-time'),base=Date.now()+3*3600000;
  const time=(minutes:number)=>setStudioTime(file,base+minutes*60000,manager,worker,'processing2');
  try{
    await time(0);
    const initialPolicy=await data<{policy:OverheadPolicy|null}>(await act(manager,{action:'cost-overhead'}));
    const established=await perform(manager,{action:'cost-set-overhead',budgetCents:270000,capacityHundredths:15000,expectedVersion:initialPolicy.policy?.version??0}) as {version:number};
    const order=await protectOrder(manager,worker,8);
    const materialId=randomUUID();
    await data(await act(manager,{action:'material-create',commandId:materialId,name:'TEST FIFO F28',productCode:null,bottleMl:5}));
    for(const [version,cents] of [[0,50],[1,100]] as const)await perform(manager,{action:'material-receive',materialId,expectedVersion:version,bottles:1,cents});
    const lot={lotId:order.lot.id,lineId:order.lineId,assignmentVersion:1};
    await perform(worker,{action:'start',...lot,expectedVersion:0});
    await perform(worker,{action:'material-use',...lot,materialId,expectedVersion:2,qualityVersion:0,amount:800});
    expect((await lookup(manager,order.orderId)).lines[0]).toMatchObject({materialCents:110,volume:800});
    await time(5);
    const zeroPolicy={action:'cost-set-overhead',commandId:randomUUID(),budgetCents:0,capacityHundredths:15000,expectedVersion:established.version};
    for (const changes of [{capacityHundredths:0},{budgetCents:-1},{budgetCents:1.5}]) {
      expect((await act(manager,{...zeroPolicy,...changes})).status()).toBe(400);
    }
    const zeroReceipt=await data(await act(manager,zeroPolicy));
    expect(await data(await act(manager,zeroPolicy))).toEqual(zeroReceipt);
    expect((await act(manager,{...zeroPolicy,commandId:randomUUID()})).status()).toBe(409);
    const newRate={action:'cost-rate',workerId:accessFixture('processing2').id,expectedVersion:0,cents:3600,commandId:randomUUID()};
    const receipt=await data(await act(manager,newRate));
    expect(await data(await act(manager,newRate))).toEqual(receipt);
    expect((await act(manager,{...newRate,cents:4000,commandId:randomUUID()})).status()).toBe(409);
    await time(10);await perform(worker,{action:'pause',...lot,expectedVersion:1,reason:'TEST Pause'});
    await time(12);await perform(worker,{action:'resume',...lot,expectedVersion:2});
    await time(17);await perform(worker,{action:'finish',...lot,expectedVersion:3});
    await perform(manager,{action:'material-count',materialId,expectedVersion:3,counted:300,reason:'surplus',note:'TEST Ohne Einkaufsbeleg'});
    await perform(worker,{action:'material-use',...lot,materialId,expectedVersion:4,qualityVersion:0,amount:300});
    const report=await lookup(manager,order.orderId);
    expect(report).toMatchObject({initialCents:null,totalCents:null,overheadCents:300,fullCents:null,lines:[{overheadShares:[{workMs:600000,cents:300},{workMs:300000,cents:0}],quantity:8,volume:1100,workMs:900000,missingRateMs:600000,
      laborCents:null,unpricedVolume:100,materialCents:null,totalCents:null}]});
    await quality(worker,order,'qc-submit');await quality(manager,order,'qc-pass');
    const ticket=(await readBoard(manager,order.orderId)).lots[0]!;
    await perform(manager,{action:'pickup-issue',orderId:order.orderId,tag:ticket.tag,expectedVersion:ticket.placementVersion,
      qualityVersion:ticket.qualityVersion,recipient:'TEST Büro',verified:true});
    await manager.goto('/orders/'+order.orderId);
    await expect(manager.getByTestId('order-cost')).toContainText('Kalkulation unvollständig');
    await expect(manager.getByTestId('order-cost')).toContainText('Arbeitszeit ohne hinterlegten Satz');
    await expect(manager.getByTestId('order-cost')).toContainText('Verbrauch ohne Einkaufspreis');
    const next=await protectOrder(manager,worker,8);
    await perform(worker,{action:'start',lotId:next.lot.id,lineId:next.lineId,assignmentVersion:1,expectedVersion:0});
    await time(27);await perform(worker,{action:'finish',lotId:next.lot.id,lineId:next.lineId,assignmentVersion:1,expectedVersion:1});
    expect((await lookup(manager,next.orderId)).lines[0]).toMatchObject({workMs:600000,laborCents:600,missingRateMs:0,overheadCents:0,fullCents:600});
    expect((await lookup(manager,order.orderId)).totalCents).toBeNull();
  }finally{await worker.close();}
});
