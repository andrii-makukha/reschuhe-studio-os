import type { CorrectableShift } from './corrections-contract';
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
export interface ShiftReceipt { action: ShiftAction; version: number; commandId: string; at: number }
export interface ShiftFact { action: ShiftAction; at: number; version: number }
export interface ShiftInterval { state: 'working' | 'onBreak'; from: number; to: number; open: boolean }
export interface ShiftDay {
  date: string; orderMs: number; workMs: number; breakMs: number; intervals: ShiftInterval[]; open: boolean; shifts: CorrectableShift[];
}
export interface ShiftMember { correctionTarget?: CorrectableShift; id: string; name: string; active: number; state: ShiftState; start: number; since: number }
export interface ShiftView {
  observedAt: number; today: string; version: number; state: ShiftState; start: number | null; since: number | null;
  workMs: number; breakMs: number; day: ShiftDay; team: ShiftMember[] | null;
}
