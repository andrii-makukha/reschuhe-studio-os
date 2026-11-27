import type { BillingDetails, InvoiceChange } from '@/invoice-archive/contract';
import { calculateMoneyLine } from '@/service-pricing/money-calculation';
import { fail } from '../processing/lot-request';

export function correctBilling(current:BillingDetails,payer:string,address:string[],lineId:string|null,cents:number|null) {
  const changes:InvoiceChange[]=[];
  if(payer!==current.payer)changes.push({field:'payer',lineId:null,before:current.payer,after:payer});
  if(address.join('\n')!==current.address.join('\n'))changes.push({field:'address',lineId:null,before:current.address.join('\n'),after:address.join('\n')});
  if(lineId===null && cents!==null || lineId!==null && (!current.lines.some(l=>l.id===lineId) || cents===null || !Number.isSafeInteger(cents) || cents<0))return fail('INVALID_INPUT');
  let billing:BillingDetails={...current,payer,address};
  const old=current.lines.find(l=>l.id===lineId);
  if(old && cents!==null && cents!==old.grossCents){
    const next=calculateMoneyLine({id:old.id,quantity:1,basis:'GROSS',unitPriceCents:cents,rateBps:old.rateBps});
    const deltaNet=next.netCents-old.netCents,deltaTax=next.taxCents-old.taxCents,deltaGross=cents-old.grossCents;
    const sum=(a:number,b:number)=>{const n=a+b;if(!Number.isSafeInteger(n)||n<0)return fail('INVALID_INPUT');return n;};
    billing={...billing,lines:current.lines.map(l=>l.id!==lineId?l:{...l,grossCents:cents,netCents:next.netCents,taxCents:next.taxCents}),
      netCents:sum(current.netCents,deltaNet),grossCents:sum(current.grossCents,deltaGross),
      taxes:current.taxes.map(g=>g.rateBps!==old.rateBps?g:{...g,netCents:sum(g.netCents,deltaNet),taxCents:sum(g.taxCents,deltaTax),grossCents:sum(g.grossCents,deltaGross)})};
    changes.push({field:'price',lineId:old.id,before:String(old.grossCents),after:String(cents)});
  }
  if(!changes.length)return fail('INVALID_INPUT');
  return {billing,changes};
}
