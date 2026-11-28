import 'server-only';
import {createHash} from 'node:crypto';
import type {PickupCount,PickupNotice} from '@/document-mail/pickup-notice';
import {pickupPhase} from '@/document-mail/pickup-notice';
import type {Locale} from '@/localization/messages';
import {one,type Sqlite} from '../customer-workspace/customer-repository';
import {readPickupLots} from '../pickup/pickup-service';

interface Preference {locale:Locale;recipient:string|null;version:number}
export function pickupNotice(db:Sqlite,orderId:string):PickupNotice|null {
  const order=one<{lifecycle:string}>(db,'SELECT lifecycle FROM orders WHERE id=?',orderId);
  if(order?.lifecycle!=='Accepted')return null;
  const lots=readPickupLots(db,orderId);
  const byUnit=new Map<PickupCount['unit'],PickupCount>();
  const parts=lots.map(lot=>{
    const state=lot.issued?'issued':lot.ready?'available':'pending';
    const group=byUnit.get(lot.unit)??{unit:lot.unit,total:0,available:0,pending:0,issued:0};
    group.total+=lot.quantity;group[state]+=lot.quantity;byUnit.set(lot.unit,group);
    return [lot.tag,lot.unit,lot.quantity,state];
  });
  const snapshot=createHash('sha256').update(JSON.stringify(parts)).digest('hex');
  const pref=one<Preference>(db,'SELECT locale,recipient,version FROM pickup_notice_orders WHERE order_id=?',orderId);
  return {counts:[...byUnit.values()],snapshot,...(pref??{locale:'de',recipient:null,version:0})};
}
// Commit the final quality decision and its pending notification together.
export function queueReadyOrder(db:Sqlite,orderId:string,actor:string,at:number) {
  const notice=pickupNotice(db,orderId);
  if(!notice||!['full','remaining'].includes(pickupPhase(notice.counts)))return;
  db.prepare(`INSERT INTO pickup_notice_orders(order_id,actor_id,ready_at,queued) VALUES(?,?,?,1)
    ON CONFLICT(order_id) DO UPDATE SET ready_at=excluded.ready_at,queued=1 WHERE pickup_notice_orders.ready_at IS NULL`)
    .run(orderId,actor,at);
}
