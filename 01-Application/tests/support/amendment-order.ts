import { reviewedShelves } from './intake-shelves';
import { randomUUID as id } from 'node:crypto';
import { createStaffAccess } from '../../src/server/staff-access/staff-access-service';
import { createCustomerWorkspace } from '../../src/server/customer-workspace/customer-service';
import { createOrderWorkspace } from '../../src/server/order-workspace/order-service';
import { createOrderPricing } from '../../src/server/service-pricing/pricing-service';
import { processingAction } from '../../src/server/processing/responsibility';
import { readProcessingQueue } from '../../src/server/processing/queue';
import { shiftAction } from '../../src/server/shifts/service';
import { assertPrivateAccessStorage } from '../../src/server/config/data-environment';
import type { DataSettings } from '../../src/server/config/data-settings';
import { berlinDate } from '../../src/shifts/berlin-calendar';
import { berlinInstant } from '../../src/shifts/work-calendar';

/**
 * Returns the offset of the suite's test clock (≤ 0): from 10:00 Berlin on, the server runs at 10:00 of the same day, so a run
 * never crosses the planned end at 17:00 or midnight, whatever the hour it starts (owner decision 13.12.2026).
 */
export async function seedAmendmentOrder(s:DataSettings,accounts:Record<string,{login:string;password:string;id:string}>) {
  assertPrivateAccessStorage(s,'test');
  const real=Date.now(),base=Math.min(real,berlinInstant(berlinDate(real),10*60)),offset=base-real;
  const start=Date.parse(new Date(base-86400000).toISOString().slice(0,10)+'T08:00:00Z');
  const minute=60000,runtimeInstanceId='amendment-fixture';
  const opts={runtimeInstanceId,now:()=>start};
  const auth=createStaffAccess(s,{...opts,policy:{absoluteMs:48*3600000,idleMs:48*3600000}});
  const token=(await auth.login(accounts.owner!)).token,worker=(await auth.login(accounts.processing!)).token;
  const customer=createCustomerWorkspace(s,opts),orders=createOrderWorkspace(s,opts),pricing=createOrderPricing(s,opts);
  const client=customer.createPrivateCustomer(token,{displayName:'TEST private',commandId:id()});
  const order=orders.createDraft(token,{accountId:client.accountId,kind:'B2C',commandId:id()});
  orders.addItem(token,{id:order.orderId,expectedVersion:order.version,mode:'new',unit:'pair',quantity:1,category:'Schuh',description:'TEST intake',conditionNote:'TEST intake inspection',commandId:id()});
  const review=orders.reviewOrder(token,{id:order.orderId});
  const intake=orders.registerOrder(token,{id:order.orderId,expectedVersion:review.versions.order,expectedCustomerVersion:review.versions.customer,reviewDigest:review.reviewDigest,intakeShelves:reviewedShelves(review),commandId:id()});
  const s1=pricing.createService(token,{nameDe:'TEST Pflege',nameRu:'TEST Уход',descriptionDe:'TEST',descriptionRu:'TEST',direction:'care',units:['pair'],categories:[],status:'active',code:'TEST_SHOE',commandId:id()});
  const tax=pricing.saveTaxConfiguration(token,{code:'TEST_TAX',expectedVersion:0,label:'TEST',mode:'vat',rate:'19',reason:'TEST fixture',active:true,commandId:id()});
  const price=pricing.publishPrice(token,{serviceId:s1.entityId,kind:'B2C',unit:'pair',amount:'9,99',basis:'GROSS',taxConfigurationId:tax.entityId,sourceNote:'TEST',active:true,expectedVersion:0,commandId:id()});
  const draft=pricing.createCommercialDraft(token,{orderId:order.orderId,expectedOrderVersion:intake.version,commandId:id()});
  const item=orders.getOrder(token,{id:order.orderId}).items[0]!;
  pricing.addLine(token,{orderId:order.orderId,expectedVersion:draft.version,orderItemId:item.id,serviceId:s1.entityId,priceVersionId:price.entityId,commandId:id()});
  const final=pricing.reviewPricing(token,{orderId:order.orderId});
  pricing.acceptPricing(token,{commandId:id(),orderId:order.orderId,expectedVersion:final.draftVersion,expectedOrderVersion:final.orderVersion,reviewDigest:final.reviewDigest,
    agreementMethod:'phone',agreementParty:'TEST Customer',agreementBasis:'TEST handover',agreementConfirmed:true});

  const lot=readProcessingQueue(s,runtimeInstanceId,token,{},start).lots[0]!,lineId=lot.services[0]!.lineId;
  const mark=(action:string,expectedVersion:number,at:number)=>shiftAction(s,runtimeInstanceId,worker,{action,expectedVersion,commandId:id()},at);
  mark('start',0,start);
  processingAction(s,runtimeInstanceId,worker,{action:'claim',lotId:lot.id,expectedVersion:0,commandId:id()},start);
  for(const [action,v,at] of [['start',0,start+60*minute],['finish',1,start+80*minute]] as const)
    processingAction(s,runtimeInstanceId,worker,{action,expectedVersion:v,lotId:lot.id,lineId,assignmentVersion:1,commandId:id()},at);
  mark('end',1,start+8*3600000);
  // F74 (owner decision 11.12.2026) closes a shift at its planned end, so the colleague's continuing shift starts on the test
  // clock's day, a few minutes before the suite, instead of yesterday.
  const now=base-5*minute,today=createStaffAccess(s,{runtimeInstanceId,now:()=>now});
  const other=await today.login(accounts.processing2!);
  shiftAction(s,runtimeInstanceId,other.token,{action:'start',expectedVersion:0,commandId:id()},now);
  return offset;
}
