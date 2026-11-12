import 'server-only';
import type { AftercareClaim, AftercareView, VisitReference } from '@/pickup/aftercare-contract';
import type { CustomerKind } from '@/customer-workspace/customer-contract';
import { accountRow, accountView, many, one, type Sqlite } from '../customer-workspace/customer-repository';
import { assetRow } from '../order-workspace/order-repository';
import { fail } from '../processing/lot-request';

export interface HandedSource {
  handoverId:number;
  handover:string;
  issuedAt:number;
  quantity:number;
  orderId:string;
  accountId:string;
  kind:CustomerKind;
  assetId:string|null;
}

export function handedSource(db:Sqlite,tagId:number) {
  return one<HandedSource>(db,`SELECT h.id handoverId,h.code handover,h.occurred_at issuedAt,h.quantity,
    w.order_id orderId,o.account_id accountId,o.kind,w.asset_id assetId
    FROM pickup_handovers h JOIN pickup_tags t ON t.id=h.tag_id JOIN work_lots w ON w.id=t.root_id
    JOIN orders o ON o.id=w.order_id WHERE t.id=?`,tagId) ?? fail('NOT_HANDED_OVER');
}

export function latestVisit(db:Sqlite,source:HandedSource) {
  if(!source.assetId) return fail('INVALID_INPUT');
  return one<VisitReference & {issuedAt:number|null}>(db,`SELECT o.id orderId,o.display_number number,t.code tag,h.occurred_at issuedAt
    FROM work_lots w JOIN orders o ON o.id=w.order_id JOIN pickup_tags t ON t.root_id=w.id AND t.part=0
    LEFT JOIN pickup_handovers h ON h.tag_id=t.id
    WHERE w.asset_id=? AND o.account_id=? AND o.kind=? ORDER BY t.id DESC LIMIT 1`,
    source.assetId,source.accountId,source.kind) ?? fail('NOT_AVAILABLE');
}

export function claimCount(db:Sqlite,handoverId:number) {
  return one<{n:number}>(db,'SELECT count(*) n FROM aftercare_claims WHERE handover_id=?',handoverId)!.n;
}

type ClaimRow = Pick<AftercareClaim,'code'|'reason'|'quantity'|'openedAt'|'openedBy'> & {
  outcome:string|null; decidedAt:number; decidedBy:string; orderId:string|null; number:string; tag:string
};
export function aftercareView(db:Sqlite,source:HandedSource,before:number):AftercareView {
  const account=accountView(accountRow(db,source.accountId,source.kind));
  let asset:AftercareView['asset']=null;
  if(source.assetId) {
    const details=assetRow(db,source.accountId,source.kind,source.assetId);
    const {issuedAt,...latest}=latestVisit(db,source);
    asset={number:details.display_number,description:details.description,
      features:[details.category,details.brand,details.model,details.size,details.color,details.material,details.identifying_marks]
        .filter((s):s is string=>Boolean(s)),latest,inStudio:issuedAt===null};
  }
  const rows=many<ClaimRow>(db,`SELECT c.code,c.quantity,c.reason,c.opened_at openedAt,s.display_name openedBy,
    d.outcome,d.decided_at decidedAt,manager.display_name decidedBy,o.id orderId,o.display_number number,t.code tag
    FROM aftercare_claims c JOIN employee_accounts s ON s.id=c.opened_by
    LEFT JOIN aftercare_decisions d ON d.claim_id=c.id LEFT JOIN employee_accounts manager ON manager.id=d.decided_by
    LEFT JOIN return_visits v ON v.claim_id=c.id LEFT JOIN pickup_tags t ON t.id=v.new_tag_id
    LEFT JOIN work_lots w ON w.id=t.root_id LEFT JOIN orders o ON o.id=w.order_id
    WHERE c.handover_id=? AND c.id<? ORDER BY c.id DESC LIMIT 16`,source.handoverId,before);
  const claims=rows.slice(0,15).map(({outcome,decidedAt,decidedBy,orderId,number,tag,...claim})=>({
    ...claim,resolution:outcome===null?null:{outcome,at:decidedAt,employee:decidedBy},visit:orderId?{orderId,number,tag}:null,
  }));
  return {account:{number:account.number,name:account.displayName,active:account.status==='active'},handover:source.handover,
    asset,claims,claimCount:claimCount(db,source.handoverId),nextBefore:rows.length>15?claims[14]!.code:null};
}
