'use client';
import {useEffect,useRef} from 'react';
import {Button,FormField,Select} from '@/components/ui/controls';
import {useLocalization} from '@/localization/localization-provider';
import {defectKinds,defectZones,defectSides,maxVisitDefects,type DraftDefect} from './defect-location';
import type {OrderItem} from './order-contract';

const kinds={soiling:'damageSoiling',scuff:'damageScuff',scratch:'damageScratch',crack:'damageCrack',delamination:'damageDelamination',
  discoloration:'damageDiscoloration',priorRepair:'damagePriorRepair',openSeam:'damageOpenSeam'} as const;
const zones={toe:'defectToe',heel:'defectHeel',sole:'defectSole',quarter:'defectQuarter',seam:'defectSeam',lining:'defectLining'} as const;
const sides={left:'defectLeft',right:'defectRight',both:'defectBoth'} as const;

export function DefectFields({rows,onChange,disabled=false}:{rows:readonly DraftDefect[];onChange:(rows:DraftDefect[])=>void;disabled?:boolean}) {
  const {messages:m}=useLocalization();
  const group=useRef<HTMLDivElement>(null);
  const focusRow=useRef<number|null>(null);
  useEffect(()=>{
    const index=focusRow.current;
    if (index===null || !group.current) return;
    focusRow.current=null;
    const row=group.current.querySelectorAll('fieldset')[index];
    const target=row?.querySelector('select')??group.current.querySelector<HTMLButtonElement>('.visit-defect-add');
    target?.focus();
  },[rows]);
  function change(key:string,patch:Partial<Pick<DraftDefect,'kind'|'zone'|'side'>>) {
    onChange(rows.map(row=>row.key===key?{...row,...patch}:row));
  }
  return <div ref={group} className="visit-defect-fields">
    {rows.map((row,index)=><fieldset key={row.key} className="visit-defect-row" data-testid="defect-row" disabled={disabled}>
      <legend>{m.damageEntry} {index+1}</legend>
      <FormField label={m.damageType}>{id=><Select id={id} required value={row.kind} data-testid="defect-kind"
        onChange={e=>change(row.key,{kind:defectKinds.find(kind=>kind===e.target.value)??''})}>
        <option value="">{m.damagePickType}</option>{defectKinds.map(kind=><option key={kind} value={kind}>{m[kinds[kind]]}</option>)}
      </Select>}</FormField>
      <div className="customer-form-pair">
        <FormField label={m.defectZone}>{id=><Select id={id} required value={row.zone} data-testid="defect-zone"
          onChange={e=>change(row.key,{zone:defectZones.find(zone=>zone===e.target.value)??''})}>
          <option value="">{m.damagePickZone}</option>{defectZones.map(zone=><option key={zone} value={zone}>{m[zones[zone]]}</option>)}
        </Select>}</FormField>
        <FormField label={m.defectSide}>{id=><Select id={id} required value={row.side} data-testid="defect-side"
          onChange={e=>change(row.key,{side:defectSides.find(side=>side===e.target.value)??''})}>
          <option value="">{m.defectPickSide}</option>{defectSides.map(side=><option key={side} value={side}>{m[sides[side]]}</option>)}
        </Select>}</FormField>
      </div>
      <Button type="button" variant="ghost" aria-label={m.damageRemove+' '+(index+1)}
        onClick={()=>{focusRow.current=index;onChange(rows.filter(entry=>entry.key!==row.key));}}>{m.damageRemove}</Button>
    </fieldset>)}
    <Button type="button" variant="secondary" className="visit-defect-add" data-testid="defect-add" disabled={disabled||rows.length>=maxVisitDefects}
      onClick={()=>{focusRow.current=rows.length;onChange([...rows,{key:crypto.randomUUID(),kind:'',zone:'',side:''}]);}}>{m.damageAdd}</Button>
    {rows.length>=maxVisitDefects&&<p role="status" className="field-help">{m.damageLimit} {maxVisitDefects}</p>}
  </div>;
}

export function DefectList({item}:{item:Pick<OrderItem,'defectZone'|'defectSide'|'defects'>}) {
  const {messages:m}=useLocalization();
  if (!item.defects?.length && !item.defectZone) return null;
  return <ul className="visit-defect-list" aria-label={m.damageList}>
    {item.defectZone&&item.defectSide&&<li>{m.damageLegacy} · {m[zones[item.defectZone]]} · {m[sides[item.defectSide]]}</li>}
    {item.defects?.map(({kind,zone,side},index)=><li key={index}>{m[kinds[kind]]} · {m[zones[zone]]} · {m[sides[side]]}</li>)}
  </ul>;
}
