import type { CorrectableShift } from './corrections-contract';
import type { ShiftControlView } from './control-contract';
export const shiftActions = ['start', 'break', 'resume', 'end'] as const;
export type ShiftAction = typeof shiftActions[number];
export type ShiftState = 'off' | 'working' | 'onBreak';
export function stateAfter(action?: ShiftAction): ShiftState {
  return action === 'start' || action === 'resume' ? 'working' : action === 'break' ? 'onBreak' : 'off';
}
export function canRecord(state: ShiftState, action: ShiftAction) {
  return state === 'off' ? action === 'start' : state === 'working' ? action === 'break' || action === 'end' : action === 'resume' || action === 'end';
}
export interface ShiftCommand { action: ShiftAction; expectedVersion: number; commandId: string }
export const generalCategories = ['reception','cleaning','preparation','other'] as const;
export type GeneralCategory = typeof generalCategories[number];
export interface GeneralState {version:number; category:GeneralCategory|null; at:number}
export interface GeneralCommand {action:'general'; category:GeneralCategory|null; expectedVersion:number; shiftVersion:number; commandId:string}
export interface ShiftReceipt { action: ShiftAction; version: number; commandId: string; at: number }
export interface ShiftFact { action: ShiftAction; at: number; version: number }
export interface ShiftInterval { state: 'working' | 'onBreak'; from: number; to: number; open: boolean }
export interface ShiftDay {
  date: string; general: {category:GeneralCategory;ms:number}[]; orderMs: number; workMs: number; breakMs: number; intervals: ShiftInterval[]; open: boolean; shifts: CorrectableShift[];
}
export interface ShiftMember { correctionTarget?: CorrectableShift; id: string; name: string; active: number; state: ShiftState; start: number; since: number }
export interface ShiftView {
  observedAt: number; today: string; version: number; state: ShiftState; start: number | null; since: number | null;
  /** F74: plan, automatic close, overtime. */
  control: ShiftControlView;
  workMs: number; breakMs: number; general: GeneralState; generalTeam: {id:string;name:string;category:GeneralCategory;ms:number}[]|null; day: ShiftDay; team: ShiftMember[] | null;
}
