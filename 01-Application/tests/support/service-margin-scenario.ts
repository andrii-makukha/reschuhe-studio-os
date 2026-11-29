import {expect,type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {rename,writeFile} from 'node:fs/promises';
import path from 'node:path';
import type {OrderCost} from '../../src/costing/contract';
import {berlinDate} from '../../src/shifts/berlin-calendar';
import {berlinChoices} from '../../src/shifts/corrections-contract';
import {accessFixture,sessionState,signIn} from './access-browser';
import {act,readBoard,readQueue} from './pickup-browser';
import {acceptInput,add,command,createDraft,data,price,registered,service,tax} from './pricing-browser';
import {clock,startTestShift,today} from './shift-browser';

const dayMs=86_400_000;
function calendarDate(anchor:string,days:number){
  return new Date(Date.parse(anchor+'T12:00:00Z')+days*dayMs).toISOString().slice(0,10);
}

/** Fully issue the same two services in successive weeks. Only protection is redone. */
export async function twoMarginWeeks(manager:Page,worker:Page) {
  const seed=berlinDate(Date.now());
  const first=calendarDate(seed,8-(new Date(seed+'T12:00Z').getUTCDay()||7));
  const second=calendarDate(first,7),after=calendarDate(second,7);
  let now:number;
  const filename=path.join(process.env.RS_DATA_ROOT!,'workday-time');
  async function at(timestamp:number) {
    now=timestamp;await writeFile(filename+'.next',String(now),{mode:0o600});await rename(filename+'.next',filename);
    for(const [page,role] of [[manager,'management'],[worker,'processing']] as const) {
      await page.clock.setFixedTime(now);
      if(!(await sessionState(page.request)).session)await signIn(page,role,{navigate:false});
    }
  }
  const onMonday=(d:string)=>at(berlinChoices(d+'T09:00')[0]!.at);
  const advance=(minutes:number)=>at(now+minutes*60000);
  const perform=(actor:Page,input:Record<string,unknown>)=>act(actor,{commandId:randomUUID(),...input}).then(r=>data(r));
  await onMonday(first);
  const vat=(await tax(manager)).receipt.entityId;
  async function offer(nameDe:string,nameRu:string,amount:string) {
    const id=(await service(manager,{nameDe,nameRu})).receipt.entityId;
    return {id,nameDe,priceId:(await price(manager,id,vat,{amount,kind:'B2B'})).entityId};
  }
  const protection=await offer('Imprägnierung','Защита','23,80');
  const care=await offer('Reinigung','Чистка','35,70');
  const special=await offer('Farbpflege','Уход за цветом','11,90');
  async function createOrder(services:typeof protection[]) {
    const {intake}=await registered(manager,'B2B',[{mode:'group',quantity:1,category:'Sneaker',dueDate:after}]);
    let draft=await createDraft(manager,intake);
    for(const s of services)draft=await add(manager,intake.id,draft.version,intake.items[0]!.id,s.id,s.priceId);
    await data(await command(manager,'accept-pricing',await acceptInput(manager,intake.id)));
    const lot=(await readQueue(manager,intake.number!)).lots[0]!;
    return {id:intake.id,number:intake.number!,lot};
  }
  type Order=Awaited<ReturnType<typeof createOrder>>;
  const materialId=randomUUID();let stockVersion=1;
  await perform(manager,{action:'material-create',commandId:materialId,name:'Pflegemittel',productCode:null,bottleMl:500});
  await perform(manager,{action:'material-receive',materialId,expectedVersion:0,bottles:1,cents:1000});
  await perform(manager,{action:'cost-set-overhead',budgetCents:180000,capacityHundredths:15000,expectedVersion:0});
  async function processLine(order:Order,name:string,minutes:number,redo=false,withMaterial=true) {
    const lineId=order.lot.services.find(line=>line.nameDe===name)!.lineId;
    const ref={lotId:order.lot.id,lineId,assignmentVersion:1},version=redo?2:0;
    await perform(worker,{...ref,action:'start',expectedVersion:version});
    if(withMaterial) {
      await perform(worker,{...ref,action:'material-use',materialId,expectedVersion:stockVersion,amount:1000,qualityVersion:redo?2:0});
      stockVersion++;
    }
    await advance(minutes);
    await perform(worker,{...ref,action:'finish',expectedVersion:version+1});
  }
  async function quality(order:Order,action:'qc-submit'|'qc-return'|'qc-pass') {
    const lot=(await readQueue(manager,order.number)).lots[0]!;
    const details=action==='qc-return'?{detail:{lines:[lot.services.find(s=>s.nameDe===protection.nameDe)!.lineId],
      reason:'Schutz ungleichmäßig',instruction:'Schutz erneuern'}}:{};
    await perform(action==='qc-submit'?worker:manager,{action,lotId:lot.id,assignmentVersion:1,
      expectedVersion:lot.quality.version,scopeKey:lot.quality.scopeKey,...details});
  }
  async function issue(order:Order) {
    await quality(order,'qc-submit');await quality(order,'qc-pass');
    const ticket=(await readBoard(manager,order.id)).lots[0]!;
    await perform(manager,{action:'pickup-issue',orderId:order.id,tag:ticket.tag,expectedVersion:ticket.placementVersion,
      qualityVersion:ticket.qualityVersion,recipient:'TEST Abholung',verified:true});
    const cost=await data<OrderCost>(await act(manager,{action:'cost-order',orderId:order.id}));
    expect(cost.closedAt).toBe(now);
    return cost;
  }
  async function claim(order:Order) {
    await perform(worker,{action:'claim',lotId:order.lot.id,expectedVersion:0});
  }
  async function endShift() {
    await data(await clock(worker,{action:'end',commandId:randomUUID(),expectedVersion:(await today(worker)).version}));
  }
  await startTestShift(worker);
  // This first order predates the rate. The closed snapshot must stay incomplete.
  const unknown=await createOrder([special]);await claim(unknown);await processLine(unknown,special.nameDe,2,false,false);
  expect((await issue(unknown)).totalCents).toBeNull();
  await perform(manager,{action:'cost-rate',workerId:accessFixture('processing').id,expectedVersion:0,cents:2400});
  const earlier=await createOrder([care,protection]);await claim(earlier);
  await processLine(earlier,care.nameDe,20);
  await processLine(earlier,protection.nameDe,10);
  expect((await issue(earlier)).totalCents).toBe(1240);
  await endShift();await onMonday(second);await startTestShift(worker);
  const later=await createOrder([care,protection]);await claim(later);
  await processLine(later,care.nameDe,10);await processLine(later,protection.nameDe,10);
  await quality(later,'qc-submit');await quality(later,'qc-return');
  await processLine(later,protection.nameDe,10,true);
  const cost=await issue(later);
  expect(cost.lines.find(l=>l.rework)).toMatchObject({nameRu:'Защита',workMs:600000,volume:1000,laborCents:400,materialCents:20,totalCents:420,fullCents:620});
  const open=await createOrder([care,protection]);
  await endShift();await onMonday(after);
  return {first,second,after,earlier,later,unknown,open,protection,care,special,cost};
}
