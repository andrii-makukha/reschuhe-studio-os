import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import type { Browser, Cookie, Page, TestInfo } from '@playwright/test';
import { expect } from '@playwright/test';
import type { QueueLot, QueuePage, QualityFact, TreatmentFact, OrderProcessingSummary } from '../../src/processing/queue-contract';
import type { AssetSummary, AssetVisit, OrderDetail, OrderPage } from '../../src/order-workspace/order-contract';
import { german as de } from '../../src/localization/dictionaries/german';
import type { OrderPricing } from '../../src/service-pricing/pricing-contract';
import { data, post } from './pricing-browser';
import { openRestoredAtelier, takeAtelierBackup } from './restored-atelier';

type Read = <T>(scope:string, operation:string, input:Record<string,unknown>)=>Promise<T>;
async function facts(read:Read, orderId:string, number:string) {
  const {lots} = await read<QueuePage>('processing','queue',{query:number});
  const history = [];
  for (const lot of lots) {
    const assignment = await read('processing','actions',{action:'history',lotId:lot.id});
    // An unassigned leaf has no performer or inspectable treatment/QC history.
    if (!lot.assignee) {
      expect(lot.treatments).toEqual({});
      expect(lot.quality.version).toBe(0);
      history.push({assignment,quality:[],services:[]});
      continue;
    }
    const quality = await read<QualityFact[]>('processing','actions',{action:'qc-history',lotId:lot.id});
    const services = [];
    for (const {lineId} of lot.services) {
      services.push(await read<TreatmentFact[]>('processing','actions',{action:'work-history',lotId:lot.id,lineId}));
    }
    history.push({assignment,quality,services});
  }
  const pricing = await read<OrderPricing>('service-pricing','get-pricing',{orderId});
  const progress = await read<OrderProcessingSummary>('processing','actions',{action:'progress',orderId});
  return {lots, history, pricing, progress};
}
export async function captureBatch(page:Page, orderId:string, number:string) {
  const read:Read = (scope,operation,input)=>post(page,scope,operation,input).then(r=>data(r));
  const before = await facts(read,orderId,number);
  const root = takeAtelierBackup();
  return {root,before,orderId,number};
}
type Replay = {scope:string; operation:string; input:Record<string,unknown>; receipt:object};
export async function verifyBatchRecovery(browser:Browser, checkpoint:Awaited<ReturnType<typeof captureBatch>>, receipts:Replay[], info:TestInfo) {
  const {root,before,orderId,number} = checkpoint;
  const restored = await openRestoredAtelier(browser,root);
  let after:Awaited<ReturnType<typeof facts>>;
  let oldSession:Cookie[];
  try {
    const manager = await restored.page(), worker = await restored.page();
    await restored.login(manager,'management');
    await restored.login(worker,'processing2');
    const read:Read = (scope,op,input)=>restored.read(manager,scope,op,input);
    expect(await facts(read,orderId,number)).toEqual(before);
    const queue = await restored.read<QueuePage>(worker,'processing','queue',{query:number});
    expect(queue.lots).toHaveLength(1);
    const lot = queue.lots[0]!;
    expect(lot).toMatchObject({mine:true,quantity:8,quality:{stage:'rework'}});
    const [lineId] = lot.quality.task!.lines;
    expect(lot.quality.task!.lines).toHaveLength(1);
    await worker.goto('/processing');
    await worker.getByRole('button',{name:de.russianLanguage,exact:true}).click();
    const card = worker.locator('[data-lot-id="'+lot.id+'"]');
    await expect(card.getByTestId('quality-card')).toContainText(lot.quality.task!.instruction);
    await card.getByTestId('quality-card').screenshot({path:info.outputPath('restored-worker-ru.png')});
    const work = lot.treatments[lineId!]!;
    const treatment = {lotId:lot.id,lineId,assignmentVersion:lot.version};
    await restored.read(worker,'processing','actions',{...treatment,action:'start',expectedVersion:work.version,commandId:randomUUID()});
    await restored.read(worker,'processing','actions',{...treatment,action:'finish',expectedVersion:work.version+1,commandId:randomUUID()});
    async function decide(actor:Page, row:QueueLot, action:'qc-submit'|'qc-pass') {
      return restored.read(actor,'processing','actions',{action,lotId:row.id,assignmentVersion:row.version,expectedVersion:row.quality.version,scopeKey:row.quality.scopeKey,commandId:randomUUID()});
    }
    const current = async () => (await read<QueuePage>('processing','queue',{query:number})).lots.find(row=>row.id===lot.id)!;
    await decide(worker,await current(),'qc-submit');
    const review = await read<OrderProcessingSummary>('processing','actions',{action:'progress',orderId});
    expect(review.quality).toMatchObject({review:{pairs:8},ready:{pairs:22}});
    await decide(manager,await current(),'qc-pass');
    for (const receipt of receipts) {
      expect(await read(receipt.scope,receipt.operation,receipt.input)).toEqual({...receipt.receipt,replayed:true});
    }
    after = await facts(read,orderId,number);
    expect(after.pricing.acceptance).toEqual(before.pricing.acceptance);
    expect(after.pricing.calculation).toEqual(before.pricing.calculation);
    expect(after.progress).toMatchObject({production:'ReadyForPickup',quality:{ready:{pairs:30}}});
    oldSession = await manager.context().cookies();
  } finally { await restored.close(); }

  const restarted = await openRestoredAtelier(browser,root);
  try {
    const manager = await restarted.page();
    await manager.context().addCookies(oldSession);
    expect((await restarted.session(manager)).session).toBeNull();
    await restarted.login(manager,'management');
    const read:Read = (scope,op,input)=>restarted.read(manager,scope,op,input);
    const reopened = await facts(read,orderId,number);
    expect(reopened).toEqual(after);
    const amounts = [before,after,reopened].map(state=>state.pricing.calculation?.grossCents);
    expect(amounts).toEqual([119940,119940,119940]);
    await writeFile(info.outputPath('recovery-measurements.json'),JSON.stringify({
      currency:'EUR', grossCents:amounts,
      checkpoint:before.progress.quality, afterRestart:reopened.progress.quality,
      initialWorkByPart:before.lots.map(row=>({
        pairs:row.quantity,
        creditedMs:Object.values(row.treatments).flatMap(t=>t.workers.map(worker=>worker.closedMs)).reduce((sum,ms)=>sum+ms,0),
      })),
      historyComparedAfterRestore:true, historyComparedAfterRestart:true, historicalReceiptsReplayed:receipts.length,
    },null,2)+'\n');
    await manager.goto('/processing');
    const cast = manager.getByTestId('batch-cast');
    await expect(cast.locator('.atelier-glass[data-visible=true] [data-facet-state=ready]')).toHaveCount(30);
    await cast.screenshot({path:info.outputPath('restarted-ready-de.png')});
  } finally { await restarted.close(); }
}


export async function verifyIndividualRecovery(browser:Browser, manager:Page, intake:OrderDetail) {
  const saved=await captureBatch(manager,intake.id,intake.number!);
  const restored=await openRestoredAtelier(browser,saved.root);
  try {
    const page=await restored.page();
    await restored.login(page,'management');
    const read:Read=(scope,operation,input)=>restored.read(page,scope,operation,input);
    const actual=await facts(read,intake.id,intake.number!);
    expect(actual).toEqual(saved.before);
    expect(actual.progress).toMatchObject({production:'InProcessing',quality:{ready:{pairs:1}},pairs:2});
    expect(new Set(intake.items.map(item=>item.assetId)).size).toBe(2);
    for(const item of intake.items) {
      const ref={id:item.assetId,accountId:intake.customer.id,kind:'B2C'};
      const asset=await read<AssetSummary>('order-workspace','get-asset',ref);
      expect(asset).toMatchObject({activeVisit:true,number:item.assetNumber});
      const visits=await read<OrderPage<AssetVisit>>('order-workspace','asset-history',ref);
      expect(visits.items).toMatchObject([{orderId:intake.id,orderNumber:intake.number,item:{assetId:item.assetId}}]);
    }
  } finally {await restored.close();}
}
