export interface VisitReference {
  orderId: string;
  number: string;
  tag: string;
}

export interface VisitOrigin extends VisitReference {
  handover: string;
  claim: string | null;
}

export interface AftercareClaim {
  code: string;
  reason: string;
  quantity: number;
  openedAt: number;
  openedBy: string;
  resolution: { outcome: string; at: number; employee: string } | null;
  visit: VisitReference | null;
}

export interface AftercareView {
  account: { number: string; name: string; active: boolean };
  handover: string;
  asset: {
    number: string;
    description: string;
    features: string[];
    latest: VisitReference;
    inStudio: boolean;
  } | null;
  claims: AftercareClaim[];
  claimCount: number;
  nextBefore: string | null;
}

type Source = { commandId: string; orderId: string; tag: string };
export type AftercareCommand =
  | (Source & {action:'aftercare-visit'; latestTag:string; verified:true; shelf:string; defects?:readonly import('../order-workspace/defect-location').VisitDefect[]; defectZone?:import('../order-workspace/defect-location').DefectZone|null; defectSide?:import('../order-workspace/defect-location').DefectSide|null; condition:string; claim:string|null})
  | (Source & {action:'aftercare-claim'; quantity:number; reason:string; expectedCount:number})
  | (Source & {action:'aftercare-close'; claim:string; outcome:string});
export type AftercareAction = AftercareCommand['action'] | 'aftercare-get';

export function isAftercareAction(action:unknown):action is AftercareAction {
  return action==='aftercare-get'||action==='aftercare-visit'||action==='aftercare-claim'||action==='aftercare-close';
}
