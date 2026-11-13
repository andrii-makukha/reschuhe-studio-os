import type { AmendmentDetails, ShiftBreak } from './amendment-contract';
import type { ShiftFact } from './shift-contract';
export interface CorrectableShift {
  first: number;
  last: number;
  start: number;
  end: number | null;
  earliestEnd: number;
  breaks: ShiftBreak[];
  revision: number;
}
export type CorrectionStatus = 'pending' | 'approved' | 'rejected';
export interface CorrectionTotals { workMs: number; breakMs: number }
export interface ShiftCorrection {
  amendment?: AmendmentDetails;
  id: number;
  referenceDate: string;
  employee: string;
  requester: string;
  marks: { action:'start'|'break'|'resume'|'end'; at:number }[];
  start: number;
  oldEnd: number | null;
  proposedEnd: number;
  reason: string;
  requestedAt: number;
  before: CorrectionTotals;
  after: CorrectionTotals;
  status: CorrectionStatus;
  reviewer: string | null;
  decisionNote: string | null;
  decidedAt: number | null;
  selfReview: boolean;
  needsSelfConfirmation: boolean;
}
export interface CorrectionPage { items: ShiftCorrection[]; next: number | null }
export interface CorrectionPreview { marks:Pick<ShiftFact,'action'|'at'>[]; before: CorrectionTotals; after: CorrectionTotals; at: number; oldEnd: number | null }
export interface CorrectionReceipt { id: number; action: 'submit'|'approve'|'reject'; commandId: string }

const parts = new Intl.DateTimeFormat('en-GB', { timeZone:'Europe/Berlin', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23' });
export function berlinWallTime(at: number): string {
  const fields = Object.fromEntries(parts.formatToParts(at).map(part=>[part.type,part.value]));
  return fields.year+'-'+fields.month+'-'+fields.day+'T'+fields.hour+':'+fields.minute;
}
/** A spring gap has zero instants. A repeated autumn minute has two, explicitly identified by offset. */
export function berlinChoices(wall: string): {at:number;offset:string}[] {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(wall) || wall<'2000' || wall>'2199-12-31T23:59') return [];
  const nominal=Date.parse(wall+':00Z');
  if (!Number.isFinite(nominal)) return [];
  return [120,60].map(minutes=>({at:nominal-minutes*60000,offset:minutes===120?'UTC+02:00':'UTC+01:00'}))
    .filter(choice=>berlinWallTime(choice.at)===wall);
}

/** Same interval arithmetic for the head of the shift, the decision preview and a single calendar day. */
export function correctionTotals(events:readonly Pick<ShiftFact,'action'|'at'>[],end:number,bounds?:readonly [number,number]):CorrectionTotals {
  let workMs=0,breakMs=0;
  for (let i=0;i<events.length;i++) {
    const fact=events[i]!;
    if(fact.action==='end')break;
    const next=events[i+1];
    const until=next&&next.action!=='end'?next.at:end;
    const duration=Math.max(0,Math.min(until,bounds?.[1]??until)-Math.max(fact.at,bounds?.[0]??fact.at));
    if(fact.action==='break')breakMs+=duration;else workMs+=duration;
  }
  return {workMs,breakMs};
}
