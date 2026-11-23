"use client";
import './capacity.css';
import {Button} from '@/components/ui/controls';
import {useLocalization} from '@/localization/localization-provider';
import {calendarDate} from '@/order-workspace/order-presentations';
import type {CapacityRow} from './capacity-contract';
import type {OrderPricing} from './pricing-contract';

export function CapacityResult({rows,pricing,dates,choose,disabled,retry,error}:{
 rows:CapacityRow[]|null;pricing:OrderPricing;dates:Readonly<Record<string,string>>;choose:(id:string,date:string)=>void;disabled:boolean;retry:()=>void;error:boolean
}){
 const {messages:m,locale}=useLocalization();
 return <section className="capacity-forecast" data-testid="capacity-result" aria-live="polite">
  <strong>{m.capacityForecast}</strong>
  {!rows&&<p>{error?m.capacityReadError:m.stateLoading}</p>}
  {rows?.map(row=>{
   const item=pricing.order.items.find(i=>i.id===row.itemId)!;
   const fits=!!row.earliest&&row.earliest<=row.requested,alternative=row.earliest&&!fits?row.earliest:null;
   return <div key={row.itemId} className="capacity-position"><h4>{item.description}</h4>
    <p>{m.capacityRequested} {calendarDate(row.requested,locale)} · {row.needed!==null?row.needed+' '+m.capacityMin:m.capacityNoNorm}</p>
    {row.needed!==null&&<p>{item.unit==='pair'?m.capacityPairs:m.capacityPieces} <b>{row.availableUnits} / {row.quantity}</b></p>}
    <p className="capacity-verdict" data-testid="capacity-verdict">{fits?m.capacityFits:row.needed===null?m.capacityAskNorm:alternative?m.capacityLate:m.capacityNoWindow}</p>
    {alternative&&<p className="capacity-next"><span>{m.capacityEarliest}</span> <time dateTime={alternative}>{calendarDate(alternative,locale)}</time></p>}
    {dates[row.itemId]&&<p className="capacity-next"><span>{m.capacityChosen}</span> <time dateTime={dates[row.itemId]}>{calendarDate(dates[row.itemId]!,locale)}</time></p>}
    {alternative&&dates[row.itemId]!==alternative&&<Button variant="secondary" data-testid="capacity-use-date" disabled={disabled} onClick={()=>choose(row.itemId,alternative)}>{m.capacityUseDate}</Button>}
   </div>;
  })}
  <Button variant="ghost" disabled={disabled} onClick={retry}>{m.capacityRefresh}</Button>
 </section>;
}
