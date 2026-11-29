import {randomUUID} from 'node:crypto';
import {rename,writeFile} from 'node:fs/promises';
import path from 'node:path';
import type {Page} from '@playwright/test';
import {berlinDate} from '../../src/shifts/berlin-calendar';
import {berlinChoices} from '../../src/shifts/corrections-contract';
import {accessFixture} from './access-browser';
import {act,readQueue} from './pickup-browser';
import {acceptInput,add,agree,command,createDraft,data,get,price,registered,service,tax} from './pricing-browser';
import {startTestShift} from './shift-browser';

export function shiftPlanClock(pages: Page[]) {
  const day=berlinDate(Date.now()+7*86_400_000);
  const file=path.join(process.env.RS_DATA_ROOT!,'workday-time');
  async function set(time:string) {
    const instant=berlinChoices(day+'T'+time)[0]!.at;
    await writeFile(file+'.next',String(instant),{mode:0o600});
    await rename(file+'.next',file);
    await Promise.all(pages.map(page=>page.clock.setFixedTime(instant)));
  }
  return {day,set};
}

export async function makeShiftPlan(manager:Page,a:Page,b:Page,day:string) {
  const cleaning=(await service(manager,{nameDe:'Pflege',nameRu:'Уход'})).receipt.entityId;
  const fee=(await service(manager,{nameDe:'Express',nameRu:'Экспресс'})).receipt.entityId;
  const other=(await service(manager,{nameDe:'Nacharbeit',nameRu:'Доработка'})).receipt.entityId;
  const taxId=(await tax(manager)).receipt.entityId;
  const prices=await Promise.all([cleaning,fee,other].map(id=>price(manager,id,taxId,{kind:'B2B'})));
  await data(await command(manager,'save-capacity',{action:'norm',serviceId:cleaning,unit:'pair',minutes:15,previous:null}));
  for(const [start,end] of [['10:00','12:00'],['14:00','14:15']]) {
    await data(await command(manager,'save-capacity',{action:'window',id:randomUUID(),workerId:accessFixture('processing').id,
      start:day+'T'+start,end:day+'T'+end}));
  }
  async function order(quantity:number,express:boolean) {
    const {intake}=await registered(manager,'B2B',[{mode:'group',quantity,category:'Sneaker',dueDate:day}]);
    if(express) {
      const itemId=intake.items[0]!.id;
      const draft=await createDraft(manager,intake);
      const base=await add(manager,intake.id,draft.version,itemId,cleaning,prices[0]!.entityId);
      await add(manager,intake.id,base.version,itemId,fee,prices[1]!.entityId);
      const feeId=(await get(manager,intake.id)).draft!.lines.find(line=>line.service.serviceId===fee)!.id;
      await data(await command(manager,'accept-pricing',{...await acceptInput(manager,intake.id),expressFeeLineIds:[feeId]}));
    }else{
      await agree(manager,intake,other,prices[2]!.entityId);
    }
    const number=intake.number!;
    return {id:intake.id,number,lot:(await readQueue(manager,number)).lots[0]!};
  }
  // Order of acceptance deliberately fills the first two-hour window before the second.
  const risk=await order(8,true), fits=await order(1,true), active=await order(2,false), dry=await order(8,false);
  await startTestShift(a);
  await startTestShift(b);
  const box=(await readQueue(manager,dry.number)).dryingPlaces!.find(place=>place.name==='Bieffe Dry Box')!;
  async function claim(p:Page,lotId:string) {
    await data(await act(p,{action:'claim',lotId,expectedVersion:0,commandId:randomUUID()}));
  }
  await claim(a,active.lot.id);
  await claim(b,dry.lot.id);
  async function work(action:'start'|'finish',version:number){
    await data(await act(a,{action,lotId:active.lot.id,lineId:active.lot.services[0]!.lineId,assignmentVersion:1,
      expectedVersion:version,commandId:randomUUID()}));
  }
  async function cycle(action:'dry-start'|'dry-end',version:number){
    await data(await act(b,{action,lotId:dry.lot.id,placeId:box.id,assignmentVersion:1,expectedVersion:version,commandId:randomUUID()}));
  }
  return {risk,fits,active,dry,work,cycle,placeId:box.id};
}
