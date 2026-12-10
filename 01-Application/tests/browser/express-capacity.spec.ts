import {expect,test,type Page} from '@playwright/test';
import {writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {accessFixture,accessOrigin,signIn} from '../support/access-browser';
import {acceptInput,add,command,createDraft,data,get,post,price,registered,service,tax} from '../support/pricing-browser';
import {german as de} from '../../src/localization/dictionaries/german';
import {russian as ru} from '../../src/localization/dictionaries/russian';
import {berlinDate} from '../../src/shifts/berlin-calendar';
import type {CapacityRow,CapacitySettings} from '../../src/service-pricing/capacity-contract';
import type {QueuePage} from '../../src/processing/queue-contract';

test('F48 reception checks two pairs, promises the available date and reserves each slot once',async({page,browser},info)=>{
 test.setTimeout(125000);
 await signIn(page,'management',{navigate:false});
 const desk=await browser.newPage({baseURL:accessOrigin});
 const day=berlinDate(Date.now()+2*86400000),later=berlinDate(Date.now()+4*86400000);
 try{
  await signIn(desk,'reception',{navigate:false});
  const cleaning=(await service(page,{nameDe:'Express-Pflege',nameRu:'Экспресс-уход'})).receipt.entityId;
  const fee=(await service(page,{nameDe:'Expresszuschlag',nameRu:'Доплата за экспресс'})).receipt.entityId;
  const taxId=(await tax(page)).receipt.entityId,basePrice=(await price(page,cleaning,taxId)).entityId,extra=(await price(page,fee,taxId)).entityId;
  async function prepare(){
   const {intake}=await registered(page,'B2C',[{mode:'group',quantity:2,description:'Две пары',dueDate:day}]);
   const item=intake.items[0]!,draft=await createDraft(page,intake);
   const base=await add(page,intake.id,draft.version,item.id,cleaning,basePrice);
   await add(page,intake.id,base.version,item.id,fee,extra);
   const feeId=(await get(page,intake.id)).draft!.lines.find(l=>l.service.serviceId===fee)!.id;
   return {order:intake,itemId:item.id,feeId};
  }
  const a=await prepare(),b=await prepare();
  const forecast=async(target:typeof a)=>data<CapacityRow[]>(await command(desk,'express-forecast',{orderId:target.order.id,expressFeeLineIds:[target.feeId]}));
  expect((await forecast(a))[0]).toMatchObject({needed:null,earliest:null});
  await page.goto('/settings?tab=norms');await page.getByText(de.capacitySettings,{exact:true}).click();
  await page.getByLabel(de.pricingService,{exact:true}).selectOption(cleaning+'/pair');
  await page.getByLabel(de.capacityPerUnit).fill('30');
  await page.getByRole('button',{name:de.capacitySaveNorm}).click();
  await expect(page.getByText(de.capacitySaved,{exact:true})).toBeVisible();
  expect((await forecast(a))[0]).toMatchObject({needed:60,earliest:null});
  const worker=accessFixture('processing').id;
  expect((await command(desk,'save-capacity',{action:'norm',serviceId:cleaning,unit:'pair',minutes:1,previous:30})).status()).toBe(403);
  for(const date of [day,later]){
   await page.getByLabel(de.capacityWorker).selectOption(worker);
   await page.getByLabel(de.capacityDay).fill(date);
   await page.getByLabel(de.capacityStart,{exact:true}).fill('09:00');await page.getByLabel(de.capacityEnd,{exact:true}).fill('10:00');
   await page.getByRole('button',{name:de.capacityPublish}).click();
   await expect.poll(async()=>(await data<CapacitySettings>(await command(page,'capacity-settings'))).windows.length).toBe(date===day?1:2);
  }
  expect((await command(page,'save-capacity',{action:'window',id:randomUUID(),workerId:worker,start:day+'T09:15',end:day+'T10:30'})).status()).toBe(409);
  const beforeB=await forecast(b);expect(beforeB[0]).toMatchObject({requested:day,earliest:day,needed:60,availableUnits:2});
  async function openReview(target:typeof a){
   await desk.goto('/orders/'+target.order.id);
   await desk.getByTestId('pricing-review').click();
   await desk.getByTestId('pricing-review-panel').getByText(ru.expressPriority,{exact:true}).click();
   await desk.getByTestId('express-fee-1').selectOption(target.feeId);
  }
  async function confirm(p:Page){
   await p.getByTestId('pricing-agreement-method').selectOption('phone');
   await p.getByTestId('pricing-field-agreementParty').fill('TEST Kunde');
   await p.getByTestId('pricing-field-agreementBasis').fill('TEST Termin telefonisch bestätigt');
   await p.getByTestId('pricing-agreement-confirmed').check();await p.getByTestId('pricing-accept').click();
   await expect(p.getByTestId('pricing-accepted')).toBeVisible();
  }
  await desk.goto('/orders');await desk.getByRole('button',{name:de.russianLanguage,exact:true}).click();
  const stale={...await acceptInput(desk,b.order.id),expressFeeLineIds:[b.feeId]};
  await openReview(a);await expect(desk.getByTestId('capacity-verdict')).toHaveText(ru.capacityFits);
  await desk.getByTestId('capacity-result').screenshot({path:info.outputPath('fits.png')});
  await confirm(desk);
  const rejected=await command(desk,'accept-pricing',stale);
  expect(rejected.status()).toBe(409);expect((await rejected.json()).error).toBe('CAPACITY_CHANGED');
  expect((await get(desk,b.order.id)).acceptance).toBeNull();
  await openReview(b);await expect(desk.getByTestId('capacity-verdict')).toHaveText(ru.capacityLate);
  await expect(desk.getByTestId('capacity-result').locator('time')).toHaveAttribute('datetime',later);
  await expect(desk.getByTestId('pricing-accept')).toBeDisabled();
  await desk.getByTestId('capacity-result').screenshot({path:info.outputPath('later.png')});
  const afterB=await forecast(b);expect(afterB[0]).toMatchObject({requested:day,earliest:later,needed:60,availableUnits:0});
  await desk.getByTestId('capacity-use-date').click();await confirm(desk);
  const snapshot=(await get(desk,b.order.id)).acceptance!.snapshot;
  expect(snapshot.expressDates?.[b.itemId]).toBe(later);expect(snapshot.items[0]!.dueDate).toBe(day);
  const queue=await data<QueuePage>(await post(page,'processing','queue',{query:b.order.number}));
  expect(queue.lots[0]).toMatchObject({express:true,dueDate:later});
  const settings=await data<CapacitySettings>(await command(page,'capacity-settings'));
  expect(settings.windows.map(w=>w.reserved)).toEqual([60,60]);
  await writeFile(info.outputPath('capacity.json'),JSON.stringify({engine:info.project.name,requested:day,next:later,
   firstOrder:a.order.number,secondOrder:b.order.number,before:beforeB[0],after:afterB[0],workerQueueDate:queue.lots[0]!.dueDate,
   reservedMinutes:settings.windows.map(w=>w.reserved),staleQuoteStatus:rejected.status()},null,2)+'\n');
 }finally{await desk.close();}
});
