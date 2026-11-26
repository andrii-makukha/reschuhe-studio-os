import 'server-only';
import {many,one,type Sqlite} from '../customer-workspace/customer-repository';
import type {DryingState} from '@/processing/queue-contract';
import {fail} from './lot-request';

export function dryingState(db:Sqlite,root:string,part:number) {
  return one<DryingState>(db,`SELECT s.place_id placeId,p.name,s.started,s.ended,
    s.version+(s.ended IS NOT NULL) version FROM drying_sessions s JOIN drying_places p ON p.id=s.place_id
    WHERE s.root_id=? AND s.part=? ORDER BY s.version DESC LIMIT 1`,root,part);
}
export function requireLotOffDryer(db:Sqlite,root:string,part:number,now:number) {
  const last=dryingState(db,root,part);
  if (!last) return;
  if (last.ended===null) return fail('DRYING_ACTIVE');
  if (now<last.ended) return fail('CLOCK_CONFLICT');
}

export function readDryingPlaces(db:Sqlite){
      return many<{id:string;name:string;capacity:number;fault:number;occupied:number|null}>(db,`SELECT p.id,p.name,p.capacity,
        ((SELECT e.kind FROM equipment_events e WHERE e.item_id=p.id ORDER BY e.version DESC LIMIT 1) IS 'fault') fault,
        (SELECT s.quantity FROM drying_sessions s WHERE s.place_id=p.id AND s.ended IS NULL) occupied
        FROM drying_places p ORDER BY p.name,p.id`).map(({occupied,fault,...p})=>({...p,outOfOrder:!!fault,busy:!!occupied,loaded:occupied??0}));
}
