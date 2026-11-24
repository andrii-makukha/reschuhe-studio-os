import 'server-only';
import {one,type Sqlite} from '../customer-workspace/customer-repository';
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
