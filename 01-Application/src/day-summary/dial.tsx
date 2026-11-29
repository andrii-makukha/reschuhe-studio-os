'use client';

import { createElement, useId, type CSSProperties } from 'react';
import { formatNumber, formatPairUnit, formatPieceQuantity } from '@/localization/formatting';
import type { Locale } from '@/localization/messages';
import type { OrderUnit } from '@/order-workspace/order-contract';
import { dayStages, type DayStage } from './contract';
import type { DayText } from './text';
import '@/motion/rolling-readout.js';

export function Readout({value,locale}:{value:number;locale:Locale}) {
  return createElement('rs-readout',{lang:locale},formatNumber(value,locale));
}

export function FloorDial({counts,choice,select,unit,locale,text}:{
  counts:Record<DayStage,number>; choice:string;select:(stage:DayStage)=>void;
  unit:OrderUnit;locale:Locale;text:DayText;
}) {
  const clip=useId().replace(/[^\w-]/g,'');
  const total=dayStages.reduce((n,stage)=>n+counts[stage],0);
  const unitText=unit==='pair'?formatPairUnit(total,locale):formatPieceQuantity(total,locale).split(' ').at(-1);
  return <div className="day-dial" data-testid="day-ring">
    <svg viewBox="0 0 246 246" aria-hidden="true" focusable="false">
      <defs><clipPath id={clip}><rect x="123" y="13" width="110" height="220"/></clipPath></defs>
      <circle cx="123" cy="123" className="day-dial-orbit" r="109"/>
      <circle cx="123" cy="123" className="day-dial-ticks" r="103" pathLength="120" strokeDasharray=".2 1.8"/>
      <circle cx="123" cy="123" className="day-dial-rail" r="85"/>
      {dayStages.map((stage,index)=>{
        const previous=dayStages.slice(0,index).reduce((n,key)=>n+counts[key],0);
        const start=total?previous/total*360:0,span=total?counts[stage]/total*360:0;
        // Only the rotation changes. Two clipped semicircles represent the exact arc up to a full turn.
        return <g key={stage} className="day-arc" data-day-arc={stage} data-stage={stage}
          data-dimmed={dayStages.some(s=>s===choice)&&choice!==stage} style={{transform:'rotate('+start+'deg)'}}
          onClick={()=>{if(counts[stage])select(stage);}}>
          {[0,180].map(turn=><g key={turn} transform={'rotate('+turn+' 123 123)'}><g clipPath={'url(#'+clip+')'}>
            <path className="day-wedge" d="M123 38 A85 85 0 0 1 123 208"
              style={{'--day-sweep':(Math.max(0,Math.min(180,span-turn))-180)+'deg'} as CSSProperties}/>
          </g></g>)}
        </g>;
      })}
      <circle cx="123" cy="123" className="day-dial-inset" r="68"/>
    </svg>
    <div className="day-dial-value" aria-hidden="true"><strong><Readout value={total} locale={locale}/></strong><span>{unitText}</span></div>
    <span className="sr-only">{text.floor} · {formatNumber(total,locale)} {unitText}</span>
  </div>;
}
