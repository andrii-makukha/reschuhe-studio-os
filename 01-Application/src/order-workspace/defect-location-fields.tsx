'use client';
import {FormField,Select} from '@/components/ui/controls';
import {useLocalization} from '@/localization/localization-provider';
import {defectZones,defectSides,isDefectZone,isDefectSide,type DefectZone,type DefectSide,type DefectSelection} from './defect-location';

const zones={toe:'defectToe',heel:'defectHeel',sole:'defectSole',quarter:'defectQuarter',seam:'defectSeam',lining:'defectLining'} as const;
const sides={left:'defectLeft',right:'defectRight',both:'defectBoth'} as const;

export function DefectLocationFields({defectZone,defectSide,onChange,disabled=false}:DefectSelection & {
  onChange:(value:DefectSelection)=>void; disabled?:boolean;
}) {
  const {messages:m}=useLocalization();
  return <div className="customer-form-pair">
    <FormField label={m.defectZone}>{id=><Select id={id} data-testid="defect-zone" value={defectZone} disabled={disabled}
      onChange={e=>{const z=e.target.value;onChange(isDefectZone(z)?{defectZone:z,defectSide}:{defectZone:'',defectSide:''});}}>
      <option value="">{m.defectUnmarked}</option>
      {defectZones.map(zone=><option key={zone} value={zone}>{m[zones[zone]]}</option>)}
    </Select>}</FormField>
    <FormField label={m.defectSide}>{id=><Select id={id} data-testid="defect-side" value={defectSide}
      required={!!defectZone} disabled={disabled||!defectZone}
      onChange={e=>onChange({defectZone,defectSide:isDefectSide(e.target.value)?e.target.value:''})}>
      <option value="">{m.defectPickSide}</option>
      {defectSides.map(side=><option key={side} value={side}>{m[sides[side]]}</option>)}
    </Select>}</FormField>
  </div>;
}

export function DefectLocationText({zone,side}:{zone?:DefectZone;side?:DefectSide}) {
  const {messages:m}=useLocalization();
  if(!zone||!side)return null;
  return <span data-testid="defect-location">{m[zones[zone]]} · {m[sides[side]]}</span>;
}
