"use client";

import { memo, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocalization } from '@/localization/localization-provider';
import { useReducedMotion } from '@/motion/motion-policy';
import { SoleStage } from './sole-stage';
import atlas from './glass-plates.json';

export type CastPart = { id: string; quantity: number; state: 'waiting'|'running'|'paused'|'finished'|'ready'|'rework'|'review' };

// Only the scene is normalized to 30 facets; human-readable quantities stay exact.
function facetOwners(parts: CastPart[]) {
  const total = parts.reduce((n,p)=>n+p.quantity,0);
  if (!total) return [];
  const counts = parts.map(p=>Math.max(1,Math.floor(30*p.quantity/total)));
  let used=counts.reduce((n,c)=>n+c,0);
  while(used!==30) {
    const step = used<30 ? 1 : -1;
    let best=-1,score=-Infinity;
    for(let i=0;i<parts.length;i++) {
      if(step<0 && counts[i]!<=1) continue;
      const deficit=step*(30*parts[i]!.quantity/total-counts[i]!);
      if(deficit>score){score=deficit;best=i;}
    }
    if(best<0) break;
    counts[best]=counts[best]!+step;used+=step;
  }
  // Toe to heel, the same direction as the approved cast.
  return parts.flatMap((p,i)=>Array.from({length:counts[i]!},()=>p)).reverse();
}

const Sculpture = memo(function Sculpture({parts,focus,angle,visible}:{parts:CastPart[];focus?:string;angle:0|1;visible:boolean}) {
  const key=useId().replace(/[^a-zA-Z0-9_-]/g,'');
  const data=atlas[angle]!,owners=facetOwners(parts),multiple=parts.length>1;
  return <svg viewBox="0 0 1024 568" className="atelier-glass" data-visible={visible} aria-hidden="true" focusable="false">
    <defs><image id={key+'-atlas'} href={'/brand/atelier-glass-'+angle+'.webp'} width={data.width} height={data.height}/>
      <radialGradient id={key+'-shade'}><stop stopColor="#031c12" stopOpacity=".76"/><stop offset="1" stopColor="#031c12" stopOpacity="0"/></radialGradient></defs>
    <g fill="none" stroke="#c3d9b6" strokeWidth="1" opacity=".4"><path d="M72 93h19m-9 -9v18 M900 442h19m-9 -9v18 M795 48h14m-7 -7v14 M167 475h15m-7 -7v14"/>
      <g transform="rotate(-19 515 323)"><ellipse cx="515" cy="323" rx="404" ry="88" strokeDasharray="2 7"/><path d="M77 323h870" opacity=".53"/></g></g>
    <ellipse cx="511" cy="337" rx="380" ry="89" transform="rotate(-19 511 337)" fill={'url(#'+key+'-shade)'}/>
    <g className="atelier-object">{data.plates.map((_,index)=>{
      const i=29-index,[x,y,w,h,sx,sy]=data.plates[i]!,owner=owners[i],dim=!!(focus&&owner?.id!==focus);
      const section=owner&&multiple ? parts.indexOf(owner)/(parts.length-1)-.5 : 0;
      return <g key={i} data-facet-state={owner?.state} data-dim={dim||undefined}
        style={{transform:'translate('+(-62*section)+'px,'+(24*section)+'px)'}}>
        <svg x={x} y={y} width={w} height={h} viewBox={[sx,sy,w,h].join(' ')} overflow="hidden">
          <use href={'#'+key+'-atlas'}/></svg>
      </g>;
    })}</g>
  </svg>;
});

const emptyParts: CastPart[]=[];
export function AtelierScene({variant='studio',lead,accent,caption,children,parts=emptyParts,focus,legend}:{
  variant?:'studio'|'entry'|'batch';lead:string;accent:string;caption?:string;children?:ReactNode;parts?:CastPart[];focus?:string;legend?:string;
}){
  const {messages:m}=useLocalization();
  const reduced=useReducedMotion(),[paused,setPaused]=useState(false),[angle,setAngle]=useState<0|1>(0);
  const ref=useRef<HTMLElement>(null);
  const materials=useMemo(()=>{
    const owners=facetOwners(parts);
    const states={waiting:0,running:1,paused:2,finished:3,rework:4,review:5,ready:6};
    return Array.from({length:30},(_,i)=>{
      const part=owners[i];const spread=part&&parts.length>1?parts.indexOf(part)/(parts.length-1)-.5:0;
      return {state:part?states[part.state]:0,shift:-40*spread,strength:focus&&part?.id!==focus?0:1};
    });
  },[parts,focus]);
  useEffect(()=>{
    const el=ref.current;if(!el)return;
    let visible=true;
    const sync=()=>{el.dataset.sleep=String(!visible||document.hidden);};
    const observer=new IntersectionObserver(([entry])=>{visible=entry?.isIntersecting??false;sync();});
    observer.observe(el);document.addEventListener('visibilitychange',sync);
    return ()=>{observer.disconnect();document.removeEventListener('visibilitychange',sync);};
  },[]);
  return <section ref={ref} className={'atelier-scene atelier-'+variant} data-paused={paused||reduced} aria-label={lead+' '+accent}>
    <div className="atelier-story"><p className="atelier-edition"><i aria-hidden="true"/>{m.atelierEdition}</p>
      <h2>{lead} <em>{accent}</em></h2>{caption&&<p className="atelier-caption">{caption}</p>}{children}</div>
    <div className="atelier-theatre"><SoleStage angle={angle} paused={paused} reduced={reduced} plates={materials}>{([0,1] as const).map(n=><Sculpture key={n} parts={parts} angle={n} focus={focus} visible={angle===n}/>)}</SoleStage>
      <div className="atelier-instruments">{legend&&<small>{legend}</small>}
        <div>{!reduced&&<button type="button" aria-pressed={paused} aria-label={m.atelierPause} onClick={()=>setPaused(!paused)}><span aria-hidden="true">{paused?'▷':'Ⅱ'}</span></button>}
        <button type="button" aria-pressed={angle===1} onClick={()=>setAngle(angle===0?1:0)}><span aria-hidden="true">⟳</span> {m.atelierAngle}</button></div>
      </div></div>
  </section>;
}
