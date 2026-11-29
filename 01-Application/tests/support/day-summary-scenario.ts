import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import type { OrderDetail } from '../../src/order-workspace/order-contract';
import type { QueueLot } from '../../src/processing/queue-contract';
import type { PricingMutationResult } from '../../src/service-pricing/pricing-contract';
import { act, markReady, readQueue } from './pickup-browser';
import { acceptInput, add, command, createDraft, data, price, serviceFields, tax, unique } from './pricing-browser';
import { startTestShift } from './shift-browser';

export const returnReason = 'На носках восьми пар остались пропуски защитного покрытия.';
const instruction = 'Повторно нанести защиту на носки и передать на проверку.';

export async function makeDayBatch(manager: Page, intake: OrderDetail, firstWorker: Page, secondWorker: Page) {
  const taxRate = await tax(manager);
  let draft = await createDraft(manager, intake);
  for (const [nameDe,nameRu,direction] of [
    ['Reinigung','Чистка','cleaning'], ['Schutz','Защита','protection']
  ] as const) {
    const configured = await data<PricingMutationResult>(await command(manager, 'create-service', {
      ...serviceFields(nameDe), nameRu, direction, code:'TEST_'+unique(), commandId:randomUUID()
    }), 201);
    const rate = await price(manager, configured.entityId, taxRate.receipt.entityId, {kind:'B2B'});
    draft = await add(manager, intake.id, draft.version, intake.items[0]!.id, configured.entityId, rate.entityId);
  }
  await data(await command(manager,'accept-pricing',await acceptInput(manager,intake.id)));
  const number = intake.number!;
  const root = (await readQueue(manager,number)).lots[0]!;
  await data(await act(manager, {action:'split',lotId:root.id,expectedVersion:root.version,first:22,second:8,commandId:randomUUID()}));
  const children = (await readQueue(manager,number)).lots;
  const big = children.find(lot => lot.quantity===22)!;
  const small = children.find(lot => lot.quantity===8)!;
  await markReady(manager,firstWorker,number,big);
  await startTestShift(secondWorker);
  await data(await act(secondWorker,{action:'claim',lotId:small.id,expectedVersion:small.version,commandId:randomUUID()}));

  const live = async ():Promise<QueueLot> => (await readQueue(manager,number)).lots.find(lot=>lot.id===small.id)!;
  const protect = small.services.find(line => line.nameRu==='Защита')!;
  async function work(lineId:string, version:number, action:'start'|'finish'){
    await data(await act(secondWorker,{action,lotId:small.id,lineId,expectedVersion:version,assignmentVersion:1,commandId:randomUUID()}));
  }
  async function quality(action:'qc-submit'|'qc-return'|'qc-pass'){
    const lot = await live();
    await data(await act(action==='qc-submit'?secondWorker:manager,{
      action,lotId:lot.id,expectedVersion:lot.quality.version,assignmentVersion:lot.version,
      scopeKey:lot.quality.scopeKey,commandId:randomUUID(),
      ...(action==='qc-return'?{detail:{lines:[protect.lineId],reason:returnReason,instruction}}:{})
    }));
  }
  for(const item of small.services){
    await work(item.lineId,0,'start');
    await work(item.lineId,1,'finish');
  }
  await quality('qc-submit');
  await quality('qc-return');
  return {id:intake.id,number,big,small,live,quality,
    startRedo:()=>work(protect.lineId,2,'start'),finishRedo:()=>work(protect.lineId,3,'finish')};
}
