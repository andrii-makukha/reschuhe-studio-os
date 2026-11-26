export const equipmentKinds = ['brush','textile','tool','machine'] as const;
export type RegisterableKind = typeof equipmentKinds[number];
export type EquipmentKind = RegisterableKind | 'dryer';
export interface EquipmentItem {
  id:string; kind:EquipmentKind; name:string; replaceOn:string|null; capacity:number|null;
  version:number; since:number|null; reason:string|null; responsible:string|null;
}
export interface EquipmentList {
  observedAt:number;
  items:EquipmentItem[];
  assignees:{id:string;name:string}[];
}
export interface EquipmentIncident {
  version:number; started:number; reason:string; reporter:string; responsible:string;
  ended:number|null; repair:string|null; repairedBy:string|null;
}
export type EquipmentCommand =
  | {action:'equipment-create'; commandId:string; kind:RegisterableKind; name:string; replaceOn:string|null}
  | {action:'equipment-fault'; commandId:string; itemId:string; expectedVersion:number; note:string; responsibleId:string|null}
  | {action:'equipment-repair'; commandId:string; itemId:string; expectedVersion:number; note:string};
