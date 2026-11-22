"use client";
import { FormField, Select } from '@/components/ui/controls';
import { useLocalization } from '@/localization/localization-provider';
import type { OrderPricing } from './pricing-contract';
import { formatCents } from './pricing-presentation';

export function ExpressAgreement({pricing,selected,disabled,onChange}:{
  pricing:OrderPricing; selected:readonly string[]; disabled:boolean; onChange:(ids:string[])=>void;
}) {
  const {messages:m,locale}=useLocalization();
  return <details open={selected.length>0 || undefined} className="order-visit-notes">
    <summary>{m.expressPriority}</summary><p className="field-help">{m.expressHelp}</p>
    {pricing.order.items.map(item=>{
      const lines=pricing.draft?.lines.filter(line=>line.orderItemId===item.id) ?? [];
      const options=lines.map(line=>({line,amount:pricing.calculation?.lines.find(row=>row.id===line.id)?.grossCents??0})).filter(row=>row.amount>0);
      const chosen=lines.find(line=>selected.includes(line.id))?.id ?? '';
      return <FormField key={item.id} label={m.expressFee+' · '+item.position+' · '+item.description}>{id=>
        <Select id={id} data-testid={'express-fee-'+item.position} disabled={disabled||!item.dueDate||lines.length<2||!options.length}
          value={chosen} onChange={event=>{const rest=selected.filter(line=>line!==chosen);onChange(event.target.value?[...rest,event.target.value]:rest);}}>
          <option value="">{m.expressStandard}</option>
          {options.map(({line,amount})=><option key={line.id} value={line.id}>{locale==='de'?line.service.nameDe:line.service.nameRu} · {formatCents(amount,locale)}</option>)}
        </Select>}</FormField>;
    })}
  </details>;
}
