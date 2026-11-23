import 'server-only';
import type {CapacityRow,CapacitySettings} from '@/service-pricing/capacity-contract';
import type {OrderPricing} from '@/service-pricing/pricing-contract';
import {berlinDate} from '@/shifts/berlin-calendar';
import {berlinChoices} from '@/shifts/corrections-contract';
import {eligible} from '../processing/leaves';
import {many,one,run,type Sqlite} from '../customer-workspace/customer-repository';
import {fail,id,keys} from './pricing-validation';

const minute=60_000;
type Gap={windowId:string;start:number;end:number};
type Allocation=Gap & {itemId:string;units:number};

export function capacitySettings(db:Sqlite,now:number):CapacitySettings {
 return {
  workers:many(db,'SELECT a.id,a.display_name name'+eligible+' ORDER BY a.display_name,a.id'),
  services:many(db,`SELECT s.id,v.name_de nameDe,v.name_ru nameRu,u.value unit,n.minutes FROM service_catalog s
   JOIN service_catalog_revisions v ON v.service_id=s.id AND v.version=s.version JOIN json_each(v.units_json) u
   LEFT JOIN express_norms n ON n.service_id=s.id AND n.unit=u.value WHERE v.status='active' ORDER BY v.name_de,s.code,u.value`),
  windows:many(db,`SELECT w.id,a.display_name name,w.starts,w.ends,w.closed,
   (SELECT coalesce(sum(b.ends-b.starts),0)/60000 FROM express_bookings b WHERE b.window_id=w.id) reserved
   FROM express_windows w JOIN employee_accounts a ON w.worker_id=a.id WHERE w.ends>? AND (w.closed=0 OR EXISTS
    (SELECT 1 FROM express_bookings b WHERE b.window_id=w.id)) ORDER BY w.starts,a.display_name`,now)
 };
}

export function changeCapacity(db:Sqlite,actor:string,raw:Record<string,unknown>,now:number) {
 if(raw.action==='norm'){
  keys(raw,['action','serviceId','unit','minutes','previous']);
  const service=id(raw.serviceId),{unit,minutes,previous}=raw;
  if((unit!=='pair'&&unit!=='piece')||typeof minutes!=='number'||!Number.isInteger(minutes)||minutes<1||minutes>1440||
    !(previous===null||typeof previous==='number'&&Number.isInteger(previous)))return fail('INVALID_INPUT');
  if(!one(db,`SELECT 1 FROM service_catalog s JOIN service_catalog_revisions v ON v.service_id=s.id AND v.version=s.version
    JOIN json_each(v.units_json) u WHERE s.id=? AND v.status='active' AND u.value=?`,service,unit))return fail('INVALID_INPUT');
  const old=one<{minutes:number}>(db,'SELECT minutes FROM express_norms WHERE service_id=? AND unit=?',service,unit)?.minutes??null;
  if(old!==previous&&old!==minutes)return fail('CONFLICT');
  run(db,`INSERT INTO express_norms VALUES(?,?,?,?) ON CONFLICT(service_id,unit) DO UPDATE SET minutes=excluded.minutes,updated_by=excluded.updated_by`,service,unit,minutes,actor);
 }else if(raw.action==='window'){
  keys(raw,['action','id','workerId','start','end']);
  const window=id(raw.id),worker=id(raw.workerId);
  if(typeof raw.start!=='string'||typeof raw.end!=='string'||raw.start.slice(0,10)!==raw.end.slice(0,10))return fail('INVALID_INPUT');
  const start=berlinChoices(raw.start),end=berlinChoices(raw.end);
  if(start.length!==1||end.length!==1||end[0]!.at<=start[0]!.at)return fail('INVALID_INPUT');
  const from=start[0]!.at,to=end[0]!.at;
  const previous=one<{worker_id:string;starts:number;ends:number;closed:number}>(db,'SELECT * FROM express_windows WHERE id=?',window);
  if(previous){if(previous.worker_id!==worker||previous.starts!==from||previous.ends!==to||previous.closed)return fail('CONFLICT');return {saved:true};}
  if(to<=now||!one(db,'SELECT 1'+eligible+' AND a.id=?',worker))return fail('INVALID_INPUT');
  if(one(db,`SELECT 1 FROM express_windows w WHERE worker_id=? AND starts<? AND ends>? AND
    (closed=0 OR EXISTS(SELECT 1 FROM express_bookings b WHERE b.window_id=w.id AND b.starts<? AND b.ends>?))`,worker,to,from,to,from))return fail('CONFLICT');
  run(db,'INSERT INTO express_windows(id,worker_id,starts,ends,updated_by) VALUES(?,?,?,?,?)',window,worker,from,to,actor);
 }else if(raw.action==='close'){
  keys(raw,['action','id']);const window=id(raw.id);
  if(!run(db,'UPDATE express_windows SET closed=1,updated_by=? WHERE id=?',actor,window).changes)return fail('NOT_FOUND');
 }else return fail('INVALID_INPUT');
 return {saved:true};
}

function freeIntervals(db:Sqlite,now:number) {
 const windows=many<{id:string;starts:number;ends:number}>(db,'SELECT w.id,w.starts,w.ends FROM express_windows w WHERE w.ends>? AND w.closed=0 AND w.worker_id IN (SELECT a.id'+eligible+') ORDER BY w.starts,w.id',now);
 const booked=many<Gap>(db,'SELECT window_id windowId, starts start,ends end FROM express_bookings WHERE ends>? ORDER BY window_id,starts',now);
 const byWindow=new Map<string,Gap[]>();
 for(const booking of booked){const list=byWindow.get(booking.windowId)??[];list.push(booking);byWindow.set(booking.windowId,list);}
 const gaps:Gap[]=[];
 for(const window of windows){
  let cursor=Math.max(window.starts,Math.ceil(now/minute)*minute);
  for(const b of byWindow.get(window.id)??[]){if(cursor<b.start)gaps.push({windowId:window.id,start:cursor,end:b.start});cursor=Math.max(cursor,b.end);}
  if(cursor<window.ends)gaps.push({windowId:window.id,start:cursor,end:window.ends});
 }
 return gaps.sort((a,b)=>a.start-b.start||a.end-b.end||a.windowId.localeCompare(b.windowId));
}

export function capacityPlan(db:Sqlite,pricing:OrderPricing,feeIds:string[],now:number) {
 const lines=pricing.draft?.lines??[],fees=new Set(feeIds);
 const items=pricing.order.items.filter(item=>lines.some(l=>l.orderItemId===item.id&&fees.has(l.id)))
   .sort((a,b)=>(a.dueDate??'').localeCompare(b.dueDate??'')||a.position-b.position);
 if(!fees.size||fees.size!==feeIds.length||items.length!==fees.size||feeIds.some(id=>!lines.some(l=>l.id===id)))return fail('INVALID_INPUT');
 const norms=new Map(many<{service_id:string;unit:string;minutes:number}>(db,'SELECT * FROM express_norms').map(n=>[n.service_id+'/'+n.unit,n.minutes]));
 const gaps=freeIntervals(db,now),rows:CapacityRow[]=[],allocations:Allocation[]=[];
 for(const item of items){
  const work=lines.filter(l=>l.orderItemId===item.id&&!fees.has(l.id));
  if(!item.dueDate||!work.length)return fail('CONDITIONS_INCOMPLETE');
  const durations=work.map(l=>norms.get(l.service.serviceId+'/'+item.unit)??0);
  const perUnit=durations.includes(0)?0:durations.reduce((a,b)=>a+b,0);
  let remaining=item.quantity,availableUnits=0,last=0;
  if(perUnit)for(const gap of gaps){
   if(!remaining)break;
   const units=Math.min(remaining,Math.floor((gap.end-gap.start)/(perUnit*minute)));
   if(!units)continue;
   const end=gap.start+units*perUnit*minute;
   allocations.push({windowId:gap.windowId,itemId:item.id,start:gap.start,end,units});
   if(berlinDate(end)<=item.dueDate)availableUnits+=units;
   gap.start=end;remaining-=units;last=Math.max(last,end);
  }
  rows.push({itemId:item.id,quantity:item.quantity,requested:item.dueDate,needed:perUnit?perUnit*item.quantity:null,earliest:remaining?null:berlinDate(last),availableUnits});
 }
 return {rows,allocations};
}

export function promisedDates(value:unknown):Record<string,string> {
 if(value===undefined)return {};
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length>100)return fail('INVALID_INPUT');
 const entries=Object.entries(value).sort(([a],[b])=>a.localeCompare(b));
 return Object.fromEntries(entries.map(([item,day])=>{
  if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day)||berlinChoices(day+'T12:00').length!==1)return fail('INVALID_INPUT');
  return [id(item),day];
 }));
}

export function reservePlan(db:Sqlite,plan:ReturnType<typeof capacityPlan>,dates:Record<string,string>) {
 if(Object.keys(dates).some(key=>!plan.rows.some(row=>row.itemId===key)))return fail('INVALID_INPUT');
 const promises:Record<string,string>={};
 for(const row of plan.rows){
  const date=dates[row.itemId]??row.requested;
  if(!row.earliest || date<row.earliest || date<row.requested)return fail('CAPACITY_CHANGED');
  promises[row.itemId]=date;
 }
 for(const a of plan.allocations)run(db,'INSERT INTO express_bookings(window_id,item_id,starts,ends,units,promised_day) VALUES(?,?,?,?,?,?)',
   a.windowId,a.itemId,a.start,a.end,a.units,promises[a.itemId]!);
 return promises;
}
