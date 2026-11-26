import 'server-only';
import {many,one,run,type Sqlite} from '../customer-workspace/customer-repository';
import {fail} from '../processing/lot-request';
import {leafSource} from '../processing/leaves';
import {roundHalfUp} from '@/service-pricing/money-calculation';
import { addOverheadTime, allocateOverhead, readCostSnapshot } from './overhead';
import type {OrderCost,ServiceCost} from '@/costing/contract';

interface Line { lineId:string; position:number; nameDe:string; nameRu:string; unit:'pair'|'piece' }
interface Labor {
  lineId:string; attempt:number; ms:number; rate:number|null;
  policyVersion:number|null; budgetCents:number|null; capacityHundredths:number|null;
}
interface Layer {
  lineId:string; cycle:number; low:number; high:number; packQty:number; bottles:number|null; cents:number|null;
}

function safeCents(value:bigint){
  const cents=Number(value);
  if(!Number.isSafeInteger(cents))throw Error('COST_OUT_OF_RANGE');
  return cents;
}
export function layerCents(low:number,high:number,packQty:number,bottles:number,cents:number){
  const price=BigInt(bottles)*BigInt(cents),volume=BigInt(packQty);
  // Differences of rounded cumulative values allocate every cent of a receipt exactly once.
  return safeCents(roundHalfUp(BigInt(high)*price,volume)-roundHalfUp(BigInt(low)*price,volume));
}
export function lastHandover(db:Sqlite,id:string):number|null {
  return one<{at:number|null}>(db,'SELECT CASE WHEN count(*)=count(handover.id) THEN max(handover.occurred_at) END at'+leafSource+' AND o.id=?',id)?.at??null;
}
function calculate(db:Sqlite,orderId:string,closedAt:number|null):OrderCost {
  const order=one<{number:string}>(db,"SELECT display_number number FROM orders WHERE id=? AND lifecycle='Accepted'",orderId)??fail('NOT_AVAILABLE');
  const lines=many<Line>(db,`SELECT l.id lineId,i.position,i.unit,r.name_de nameDe,r.name_ru nameRu FROM commercial_acceptances a
    JOIN commercial_lines l ON l.draft_id=a.draft_id JOIN order_items i ON i.id=l.order_item_id
    JOIN service_catalog_revisions r ON r.service_id=l.service_id AND r.version=l.service_version
    WHERE a.order_id=? ORDER BY i.position,r.name_de,l.id`,orderId);
  const descriptors=new Map(lines.map(line=>[line.lineId,line]));
  const groups=new Map<string,{row:ServiceCost; ratedWork:bigint}>();
  function group(lineId:string,rework:boolean){
    const key=lineId+(rework?'#redo':'#first');
    let found=groups.get(key);
    if(!found){
      const line=descriptors.get(lineId);
      if(!line)throw Error('INVALID_COST_SCOPE');
      found={row:{...line,rework,quantity:0,workMs:0,volume:0,laborCents:0,materialCents:0,totalCents:0,missingRateMs:0,unpricedVolume:0,
        missingOverheadMs:0,overheadCents:0,fullCents:0,overheadShares:[]},ratedWork:0n};
      groups.set(key,found);
    }
    return found;
  }
  for(const line of lines)group(line.lineId,false);
  // The same eight pairs may have several pauses, material postings or rework attempts.
  // Count the affected units once per service, part and phase.
  const quantities=many<{lineId:string; redo:number; qty:number}>(db,`SELECT lineId,redo,sum(qty) qty FROM (
    SELECT root,part,lineId,redo,max(qty) qty FROM (
      SELECT t.root_id root,t.part,t.line_id lineId,(t.attempt>1) redo,t.quantity qty
      FROM work_lots w JOIN treatment_events t ON t.root_id=w.id WHERE w.order_id=?
      UNION ALL
      SELECT m.root_id,m.part,u.line_id,(u.quality_version>0),m.pairs FROM work_lots w JOIN stock_movements m ON m.root_id=w.id
      JOIN stock_service_uses u ON u.movement_id=m.id WHERE w.order_id=?)
    GROUP BY root,part,lineId,redo) GROUP BY lineId,redo`,orderId,orderId);
  for(const entry of quantities)group(entry.lineId,Boolean(entry.redo)).row.quantity=entry.qty;
  const labor=many<Labor>(db,`SELECT t.line_id lineId,t.attempt,t.credit_ms ms,r.hourly_cents rate,
    policy.version policyVersion, policy.budget_cents budgetCents, policy.capacity_hundredths capacityHundredths
    FROM work_lots w JOIN treatment_events t ON t.root_id=w.id
    LEFT JOIN treatment_rate_refs ref ON ref.root_id=t.root_id AND ref.part=t.part AND ref.line_id=t.line_id AND ref.version=t.version-1
    LEFT JOIN labor_rates r ON r.id=ref.rate_id
    LEFT JOIN treatment_overhead_refs oh ON oh.root_id=t.root_id AND oh.part=t.part AND oh.line_id=t.line_id AND oh.version=t.version-1
    LEFT JOIN overhead_policies policy ON policy.id=oh.policy_id
    WHERE w.order_id=? AND t.kind IN ('pause','finish')`,orderId);
  for(const entry of labor){
    const bucket=group(entry.lineId,entry.attempt>1);
    bucket.row.workMs+=entry.ms;
    if (entry.policyVersion === null || entry.budgetCents === null || entry.capacityHundredths === null) {
      bucket.row.missingOverheadMs += entry.ms;
    } else {
      addOverheadTime(bucket.row.overheadShares, {version: entry.policyVersion, budgetCents: entry.budgetCents,
        capacityHundredths: entry.capacityHundredths}, entry.ms);
    }
    if(entry.rate===null)bucket.row.missingRateMs+=entry.ms;
    else bucket.ratedWork+=BigInt(entry.ms)*BigInt(entry.rate);
  }
  const layers=many<Layer>(db,`SELECT u.line_id lineId,u.quality_version cycle,
    max(o.start_qty,i.start_qty)-i.start_qty low,min(o.end_qty,i.end_qty)-i.start_qty high,
    i.end_qty-i.start_qty packQty,p.bottles,p.unit_cents cents
    FROM work_lots w JOIN stock_movements m ON m.root_id=w.id
    JOIN stock_service_uses u ON u.movement_id=m.id JOIN stock_cost_ranges o ON o.movement_id=m.id
    JOIN stock_cost_ranges i ON i.material_id=o.material_id AND i.incoming=1 AND i.end_qty>o.start_qty AND i.start_qty<o.end_qty
    JOIN stock_movements p ON p.id=i.movement_id AND p.version<m.version WHERE w.order_id=?`,orderId);
  for(const layer of layers){
    const {row}=group(layer.lineId,layer.cycle>0),qty=layer.high-layer.low;
    row.volume+=qty;
    if(layer.cents===null||layer.bottles===null)row.unpricedVolume+=qty;
    else row.materialCents!+=layerCents(layer.low,layer.high,layer.packQty,layer.bottles,layer.cents);
  }
  // A stable line order also determines which phase receives a rounding cent.
  const result: ServiceCost[] = [];
  for (const line of lines) {
    for (const phase of ['#first', '#redo']) {
      const bucket = groups.get(line.lineId + phase);
      if (bucket) result.push(bucket.row);
    }
  }
  allocateOverhead(result);
  for(const {row,ratedWork} of groups.values()){
    row.laborCents=row.missingRateMs?null:safeCents(roundHalfUp(ratedWork,3600000n));
    if(row.unpricedVolume)row.materialCents=null;
    row.totalCents=row.laborCents===null||row.materialCents===null?null:row.laborCents+row.materialCents;
    row.overheadCents = row.missingOverheadMs ? null : row.overheadShares.reduce((sum, share) => sum + share.cents, 0);
    row.fullCents = row.totalCents === null || row.overheadCents === null ? null : row.totalCents + row.overheadCents;
  }
  const unattributedVolume=one<{qty:number}>(db,`SELECT coalesce(-sum(m.delta),0) qty
    FROM work_lots w JOIN stock_movements m ON m.root_id=w.id LEFT JOIN stock_service_uses u ON u.movement_id=m.id
    WHERE w.order_id=? AND u.movement_id IS NULL`,orderId)!.qty;
  function sum(rework:boolean){
    const selected=result.filter(line=>line.rework===rework);
    return selected.some(line=>line.totalCents===null)?null:selected.reduce((total,line)=>total+line.totalCents!,0);
  }
  const initialCents=sum(false),reworkCents=sum(true);
  const totalCents = initialCents===null || reworkCents===null || unattributedVolume>0 ? null : initialCents+reworkCents;
  const overheadCents = result.some(row => row.overheadCents === null) ? null : result.reduce((sum,row) => sum + row.overheadCents!, 0);
  const fullCents = totalCents === null || overheadCents === null ? null : totalCents+overheadCents;
  return {number:order.number, closedAt, lines:result, unattributedVolume, initialCents, reworkCents, totalCents,
    overheadCents, fullCents, legacyDirectOnly:false};
}

export function costForOrder(db:Sqlite,orderId:string):OrderCost {
  const saved=one<{snapshot:string}>(db,'SELECT snapshot FROM closed_order_costs WHERE order_id=?',orderId);
  return saved?readCostSnapshot(saved.snapshot):calculate(db,orderId,lastHandover(db,orderId));
}
export function sealIssuedOrder(db:Sqlite,orderId:string){
  const closedAt=lastHandover(db,orderId);
  if(closedAt!==null)run(db,'INSERT INTO closed_order_costs VALUES(?,?,?)',orderId,closedAt,JSON.stringify(calculate(db,orderId,closedAt)));
}
