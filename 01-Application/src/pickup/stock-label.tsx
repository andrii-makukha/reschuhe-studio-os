"use client";
import { useMemo } from 'react';
import { createPortal } from 'react-dom';
import JsBarcode from 'jsbarcode';
import { Button, Dialog } from '@/components/ui/controls';
import { useLocalization } from '@/localization/localization-provider';

function Barcode({code}:{code:string}) {
  const bits=useMemo(()=>{
    const target:{encodings?:{data:string}[]}={};
    JsBarcode(target,code,{format:'CODE128',displayValue:false});
    return target.encodings!.map(segment=>segment.data).join('');
  },[code]);
  // Ten white modules at either end provide the quiet zones at every print scale.
  return <svg width={(bits.length+20)*1.5} height={60} viewBox={`0 0 ${bits.length+20} 40`} className="pu-barcode" role="img" aria-label={code} shapeRendering="crispEdges">
    <rect width="100%" height="100%" fill="white"/>
    {Array.from(bits.matchAll(/1+/g),run=><rect key={run.index} x={10+run.index!} y={3} width={run[0].length} height={34} fill="black"/>)}
  </svg>;
}

export interface StockLabelData {code:string;title:string;detail:string}
function Label({label}:{label:StockLabelData}) {
  return <div className="pu-label">
    <div className="pu-label-top"><img src="/brand/reschuhe-rs.svg" width="32" height="32" alt="ReSchuhe"/><span>{label.title}</span></div>
    <strong>{label.code}</strong><Barcode code={label.code}/>
    {label.detail&&<p>{label.detail}</p>}
  </div>;
}
export function StockLabel({label,close}:{label:StockLabelData;close:()=>void}) {
  const {messages:m}=useLocalization();
  return <><Dialog open title={m.puPrintTag} closeLabel={m.close} onClose={close}>
    <div data-testid="print-label-preview"><Label label={label}/></div>
    <Button onClick={()=>window.print()}>{m.puPrint}</Button>
  </Dialog>
    {createPortal(<div className="pu-print-sheet" aria-hidden="true"><Label label={label}/></div>,document.body)}
  </>;
}
