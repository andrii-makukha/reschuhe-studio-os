import type { ShiftAction } from './shift-contract';

export type AttendanceMark = { action: ShiftAction; at: number };
export type ShiftEdit =
  | { kind: 'arrival'; at: number }
  | { kind: 'break'; index: number | null; from: number; to: number | null }
  | { kind: 'remove-break'; index: number };
export interface ShiftBreak { from: number; to: number | null; resumed: boolean }
export interface AmendmentDetails { edit: ShiftEdit; afterMarks: AttendanceMark[] }
export function recordedBreaks(marks:readonly AttendanceMark[]):ShiftBreak[] {
  return marks.flatMap((mark,index) => {
    if(mark.action!=='break')return [];
    const next=marks[index+1];
    return [{from:mark.at,to:next?.at??null,resumed:next?.action==='resume'}];
  });
}
