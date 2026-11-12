import 'server-only';
import { createHash } from 'node:crypto';
import type {QualityAction, QualityStatus, QueueService} from '@/processing/queue-contract';
import {one,many,type Sqlite} from '../customer-workspace/customer-repository';

export type ResultRef={id:string;v:number;attempt:number};
type Head={kind:QualityAction;version:number;results:string;selected:string;reason:string|null;instruction:string|null;occurred_at:number};
export const qualityHead=(db:Sqlite,root:string,part:number)=>one<Head>(db,
 'SELECT kind,version,results,selected,reason,instruction,occurred_at FROM quality_events WHERE root_id=? AND part=? ORDER BY version DESC LIMIT 1',root,part);

export function pendingRedo(head:Head|undefined,line:string,version:number){
 return head?.kind==='qc-return' && (JSON.parse(head.selected) as string[]).includes(line)
   && (JSON.parse(head.results) as ResultRef[]).some(r=>r.id===line&&r.v===version);
}
export function qualityState(db:Sqlite,root:string,part:number,scope:QueueService[],reviewer:string|null){
 const head=qualityHead(db,root,part);
 const rows=many<{id:string;v:number;attempt:number;kind:string;at:number}>(db,`SELECT line_id id,version v,attempt,kind,occurred_at at FROM treatment_events t
 WHERE root_id=? AND part=? AND NOT EXISTS(SELECT 1 FROM treatment_events n WHERE n.root_id=t.root_id AND n.part=t.part AND n.line_id=t.line_id AND n.version=t.version+1)`,root,part);
 const byLine=new Map(rows.map(row=>[row.id,row]));
 const results:ResultRef[]=scope.map(s=>{const row=byLine.get(s.lineId);return {id:s.lineId,v:row?.v??0,attempt:row?.attempt??0};});
 const stage=head?.kind==='qc-pass'?'ready':head?.kind==='qc-submit'?'review':head?'rework':'working';
 const selfReview=stage==='review'&&reviewer!==null&&!!one(db,`SELECT 1 FROM treatment_events t JOIN json_each(?) r
 ON t.line_id=r.value->>'$.id' AND t.attempt=r.value->>'$.attempt' WHERE t.root_id=? AND t.part=? AND t.worker_id=? LIMIT 1`,JSON.stringify(results),root,part,reviewer);
 const lastReturn=head?.kind==='qc-return'?head:stage==='review'&&head&&head.version>1?one<Head>(db,
  'SELECT reason,instruction,selected FROM quality_events WHERE root_id=? AND part=? AND version=? AND kind=?',root,part,head.version-1,'qc-return'):undefined;
 const task=lastReturn?{reason:lastReturn.reason!,instruction:lastReturn.instruction!,lines:JSON.parse(lastReturn.selected) as string[]}:null;
 const version=head?.version??0;
 const status:QualityStatus={stage,version,scopeKey:createHash('sha256').update(JSON.stringify(results)).digest('hex'),
   selfReview, cycle:Math.floor(version/2)+(stage==='ready'?0:1),task,
   canSubmit:(stage==='working'||stage==='rework')&&results.length>0&&results.every(r=>byLine.get(r.id)?.kind==='finish'&&!pendingRedo(head,r.id,r.v))};
 return {status,results,at:Math.max(head?.occurred_at??0,...rows.map(r=>r.at))};
}
