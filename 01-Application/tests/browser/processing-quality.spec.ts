import {test,expect,type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {captureBatch,verifyBatchRecovery,verifyIndividualRecovery} from '../support/verify-batch-recovery';
import {startTestShift} from '../support/shift-browser';
import {accessOrigin,signIn} from '../support/access-browser';
import {post,data,registered,createDraft,add,acceptInput,command,tax,price,unique,get} from '../support/pricing-browser';
import type {PricingMutationResult} from '../../src/service-pricing/pricing-contract';
import type {QueuePage,QueueLot,QualityFact,TreatmentFact,OrderProcessingSummary} from '../../src/processing/queue-contract';
import {german as de} from '../../src/localization/dictionaries/german';
import {russian as ru} from '../../src/localization/dictionaries/russian';

const act=(p:Page,v:Record<string,unknown>)=>post(p,'processing','actions',v);
const read=(p:Page,rs:string)=>post(p,'processing','queue',{query:rs}).then(r=>data<QueuePage>(r));
const lotCard=(p:Page,id:string)=>p.locator('[data-lot-id="'+id+'"]');
const qc=(lot:QueueLot,action:string)=>({action,lotId:lot.id,expectedVersion:lot.quality.version,assignmentVersion:lot.version,scopeKey:lot.quality.scopeKey,commandId:randomUUID()});
async function show(p:Page,rs:string){
 await p.goto('/processing');await p.getByLabel(de.queueSearch).fill(rs);await p.getByLabel(de.queueSearch).press('Enter');
}
async function confirm(p:Page,lot:string,label:string,button:string=de.qConfirm){
 await lotCard(p,lot).getByRole('button',{name:label,exact:true}).click();
 await p.getByRole('dialog').getByRole('button',{name:button,exact:true}).click();
}

test('07.4 Atelier: 22 ready, 8 returned only for protection, new attempt and independent repeat review',async({page,browser},info)=>{
 test.setTimeout(125000);
 await signIn(page,'management',{navigate:false});
 const taxRule=await tax(page);
 const {intake,registerInput,registration}=await registered(page,'B2B',[{mode:'group',quantity:30,category:'Lederschuhe'}]);
 let draft=await createDraft(page,intake);
 for(const [nameDe,nameRu,direction] of [['Reinigung','Чистка','cleaning'],['Imprägnierung','Защита','protection']] as const){
  const s=await data<PricingMutationResult>(await command(page,'create-service',{commandId:randomUUID(),code:'TEST_'+unique(),nameDe,nameRu,direction,units:['pair'],categories:[],status:'active'}),201);
  const rate=await price(page,s.entityId,taxRule.receipt.entityId,{kind:'B2B'});
  draft=await add(page,intake.id,draft.version,intake.items[0]!.id,s.entityId,rate.entityId);
 }
 const agreement=await acceptInput(page,intake.id);
 const acceptedReceipt=await data<PricingMutationResult>(await command(page,'accept-pricing',agreement));
 const accepted=await get(page,intake.id),rs=intake.number!,root=(await read(page,rs)).lots[0]!;
 await data(await act(page,{action:'split',lotId:root.id,first:22,second:8,expectedVersion:0,commandId:randomUUID()}));
 const [first,second]=(await read(page,rs)).lots as [QueueLot,QueueLot];
 const a=await browser.newPage({baseURL:accessOrigin}),b=await browser.newPage({baseURL:accessOrigin}),reception=await browser.newPage({baseURL:accessOrigin});
 try{
  await signIn(a,'processing',{navigate:false});await signIn(b,'processing2',{navigate:false});await signIn(reception,'reception',{navigate:false});
  await Promise.all([startTestShift(a),startTestShift(b)]);
  for(const [lot,p] of [[first,a],[second,b]] as const){
   await data(await act(p,{action:'claim',lotId:lot.id,expectedVersion:0,commandId:randomUUID()}));
   for(const service of lot.services){
    const base={lotId:lot.id,lineId:service.lineId,assignmentVersion:1};
    await data(await act(p,{...base,action:'start',commandId:randomUUID(),expectedVersion:0}));
    await data(await act(p,{...base,action:'finish',commandId:randomUUID(),expectedVersion:1}));
   }
   await show(p,rs);await confirm(p,lot.id,de.qcSubmit);
   await expect(lotCard(p,lot.id).getByTestId('quality-card')).toHaveAttribute('data-stage','review');
  }
  await show(page,rs);
  await confirm(page,first.id,de.qcPass);
  await expect(lotCard(page,first.id).getByTestId('quality-card')).toHaveAttribute('data-stage','ready');
  const pending=(await read(page,rs)).lots.find(l=>l.id===second.id)!;
  const stale=qc(pending,'qc-pass');
  for(const p of [a,b,reception])expect((await act(p,stale)).status()).toBe(403);
  await lotCard(page,second.id).getByRole('button',{name:de.qcReturn,exact:true}).click();
  const dialog=page.getByRole('dialog'),reason='На носках восьми пар есть пропуски покрытия.',task='Восстановить защиту на носках всех восьми пар по карте материала.';
  await dialog.getByLabel('Imprägnierung',{exact:true}).check();await dialog.getByLabel(de.qcWhy).fill(reason);
  await expect(dialog.getByRole('button',{name:de.qConfirm})).toBeDisabled();await dialog.getByLabel(de.qcTask).fill(task);
  await dialog.getByRole('button',{name:de.qConfirm}).click();
  await expect(lotCard(page,second.id).getByTestId('quality-card')).toHaveAttribute('data-stage','rework');
  const progress=()=>act(reception,{action:'progress',orderId:intake.id}).then(r=>data<OrderProcessingSummary>(r));
  expect(await progress()).toMatchObject({production:'InProcessing',pairs:30,quality:{ready:{pairs:22},rework:{pairs:8}},work:{finished:3,required:4}});
  expect(JSON.stringify(await progress())).not.toContain(reason);
  const cast=page.getByTestId('batch-cast'),facets=cast.locator('.atelier-glass[data-visible=true] .atelier-object');
  await expect(facets.locator('[data-facet-state=ready]')).toHaveCount(22);await expect(facets.locator('[data-facet-state=rework]')).toHaveCount(8);
  await cast.screenshot({path:info.outputPath('manager-22-8.png')});
  expect((await act(page,stale)).status()).toBe(409);
  const checkpoint=await captureBatch(page,intake.id,rs);
  const before=(await read(b,rs)).lots[0]!,coat=before.services.find(s=>s.nameRu==='Защита')!.lineId,clean=before.services.find(s=>s.nameRu==='Чистка')!.lineId;
  expect(before.quality.task).toEqual({lines:[coat],reason,instruction:task});
  expect((await act(b,qc(before,'qc-submit'))).status()).toBe(409);
  expect((await act(b,{action:'start',lotId:second.id,lineId:clean,assignmentVersion:1,expectedVersion:2,commandId:randomUUID()})).status()).toBe(409);
  await b.reload();await b.getByRole('button',{name:de.russianLanguage,exact:true}).click();
  const card=lotCard(b,second.id),sheet=card.getByTestId('quality-card');
  await expect(sheet).toContainText(reason);await expect(sheet).toContainText(task);await expect(card.getByRole('button',{name:ru.qcStartRedo})).toHaveCount(1);
  await expect(card.getByRole('button',{name:ru.qcPass})).toHaveCount(0);
  await sheet.screenshot({path:info.outputPath('worker-task-ru.png')});
  await card.getByRole('button',{name:ru.qcStartRedo}).click();
  await confirm(b,second.id,ru.workFinish,ru.qConfirm);
  await confirm(b,second.id,ru.qcAgain,ru.qConfirm);
  await expect(sheet).toContainText(ru.qcRepeat);
  expect(await progress()).toMatchObject({production:'QualityControl',quality:{ready:{pairs:22},review:{pairs:8},rework:{pairs:0}}});
  expect((await act(page,{...stale,commandId:randomUUID()})).status()).toBe(409);
  await expect(lotCard(page,second.id).getByTestId('quality-card')).toContainText(de.qcRepeat,{timeout:10000});
  await confirm(page,second.id,de.qcPass);
  await expect(lotCard(page,second.id).getByTestId('quality-card')).toHaveAttribute('data-stage','ready');
  expect(await progress()).toMatchObject({production:'ReadyForPickup',quality:{ready:{pairs:30,pieces:0},rework:{pairs:0},review:{pairs:0}}});
  const facts=await data<QualityFact[]>(await act(page,{action:'qc-history',lotId:second.id}));
  expect(facts.map(f=>f.kind)).toEqual(['qc-pass','qc-submit','qc-return','qc-submit']);
  const work=async(lineId:string)=>data<TreatmentFact[]>(await act(page,{action:'work-history',lotId:second.id,lineId}));
  expect((await work(coat)).map(f=>f.attempt)).toEqual([2,2,1,1]);expect((await work(clean)).map(f=>f.attempt)).toEqual([1,1]);
  const final=await get(page,intake.id);expect(final.acceptance).toEqual(accepted.acceptance);expect(final.calculation).toEqual(accepted.calculation);
  await page.getByRole('button',{name:de.russianLanguage,exact:true}).click();
  await lotCard(page,second.id).getByRole('button',{name:ru.qcHistory}).click();await expect(page.getByRole('dialog')).toContainText(task);
  await page.getByRole('dialog').screenshot({path:info.outputPath('repeat-review-ru.png')});
  await test.step('07.5 restore the halfway backup, finish rework and verify a fresh server login',()=>verifyBatchRecovery(browser,checkpoint,[
   {scope:'order-workspace',operation:'register-order',input:registerInput,receipt:registration},
   {scope:'service-pricing',operation:'accept-pricing',input:agreement,receipt:acceptedReceipt},
  ],info));
 }finally{await Promise.all([a.close(),b.close(),reception.close()]);}
});

test('07.4 Atelier: a manager who performed the service records a visibly labelled self-review with a reason',async({page,browser},info)=>{
 test.setTimeout(60000);
 await signIn(page,'management',{navigate:false});
 const {intake}=await registered(page,'B2C',[{},{}]);
 const t=await tax(page),s=await data<PricingMutationResult>(await command(page,'create-service',{commandId:randomUUID(),code:'TEST_'+unique(),nameDe:'Reinigung',nameRu:'Чистка',direction:'cleaning',units:['pair'],categories:[],status:'active'}),201);
 const rate=await price(page,s.entityId,t.receipt.entityId),draft=await createDraft(page,intake);
 const firstLine=await add(page,intake.id,draft.version,intake.items[0]!.id,s.entityId,rate.entityId);
 const coat=await data<PricingMutationResult>(await command(page,'create-service',{commandId:randomUUID(),code:'TEST_'+unique(),nameDe:'Schutz',nameRu:'Защита',direction:'protection',units:['pair'],categories:[],status:'active'}),201);
 const coatRate=await price(page,coat.entityId,t.receipt.entityId);
 const next=await add(page,intake.id,firstLine.version,intake.items[0]!.id,coat.entityId,coatRate.entityId);
 await add(page,intake.id,next.version,intake.items[1]!.id,s.entityId,rate.entityId);
 await data(await command(page,'accept-pricing',await acceptInput(page,intake.id)));
 const lot=(await read(page,intake.number!)).lots.find(l=>l.services.length===2)!;
 await data(await act(page,{action:'claim',lotId:lot.id,expectedVersion:0,commandId:randomUUID()}));
 await startTestShift(page);
 for(const [index,service] of lot.services.entries()){
  for(const [i,action] of ['start','finish'].entries())await data(await act(page,{action,lotId:lot.id,lineId:service.lineId,assignmentVersion:1,expectedVersion:i,commandId:randomUUID()}));
  if(index===0){
   const partial=(await read(page,intake.number!)).lots.find(row=>row.id===lot.id)!;
   expect((await act(page,qc(partial,'qc-submit'))).status()).toBe(409);
  }
 }
 await show(page,intake.number!);await confirm(page,lot.id,de.qcSubmit);
 await expect(lotCard(page,lot.id).getByText(de.qcSelf,{exact:true})).toBeVisible();
 await lotCard(page,lot.id).getByRole('button',{name:de.qcPass}).click();
 const dialog=page.getByRole('dialog'),reason='Nur eine prüfberechtigte Person im Dienst.';
 await expect(dialog.getByRole('button',{name:de.qConfirm})).toBeDisabled();
 await dialog.getByLabel(de.qcSelfWhy).fill(reason);
 await dialog.screenshot({path:info.outputPath('self-review-de.png')});
 await dialog.getByRole('button',{name:de.qConfirm}).click();
 await expect(lotCard(page,lot.id).getByTestId('quality-card')).toHaveAttribute('data-stage','ready');
 const history=await data<QualityFact[]>(await act(page,{action:'qc-history',lotId:lot.id}));
 expect(history[0]).toMatchObject({kind:'qc-pass',selfReason:reason,actor:'TEST management'});
 await test.step('07.5 two AS survive recovery with one ready pair and two active visits',()=>verifyIndividualRecovery(browser,page,intake));
});
