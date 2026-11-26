import type {EquipmentList} from './equipment';
import type {Material} from './materials';
import type {DryingPlace} from '@/processing/queue-contract';

export interface MaterialProfile {
  code:string; titleDe:string; titleRu:string; bodyDe:string; bodyRu:string; revision:number;
}
export interface InventoryView {profiles:MaterialProfile[]; cards:Material[]; places:DryingPlace[]; equipment:EquipmentList}
export type ProfileChange={action:'material-profile';commandId:string;expectedVersion:number} & Omit<MaterialProfile,'revision'>;

// Product illustrations on the eight original studio reference sheets, in design coordinates.
export const illustrations:Record<string,string>={
 A:'155 397 303 263',B:'205 413 280 214',C:'210 338 266 260',D:'145 341 337 222',
 H:'225 356 255 222',I:'154 377 313 228',J:'170 356 317 237',K:'194 381 312 251'
};
