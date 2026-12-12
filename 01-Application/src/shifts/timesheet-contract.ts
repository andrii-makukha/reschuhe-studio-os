import type { ShiftInterval } from './shift-contract';
import type { TimesheetControl } from './control-contract';

export type PeriodKind = 'week' | 'month';
export interface PeriodDay {
  date: string;
  workMs: number;
  breakMs: number;
  intervals: ShiftInterval[];
  open: boolean;
  pending: number[];
}
export interface TimesheetFacts {
  kind: PeriodKind;
  first: string;
  last: string;
  employee: { id: string; name: string };
  days: PeriodDay[];
  workMs: number;
  breakMs: number;
  openSince: number | null;
  pending: { id: number; type: 'end' | 'arrival' | 'break'; date: string }[];
  lastCorrection: { id: number; name: string; requester: string; at: number } | null;
  /** F74 §3.6; absent in periods before the first F74 shift, so their digest and approvals stay as they were. */
  control?: TimesheetControl;
}
export interface PeriodApproval { version: number; reviewer: string; at: number; digest: string }
export interface TimesheetView extends TimesheetFacts {
  observedAt: number;
  ended: boolean;
  digest: string;
  status: 'running' | 'blocked' | 'ready' | 'changed' | 'approved';
  history: PeriodApproval[];
}
export interface SheetMember { id: string; name: string; active: number }
export const sheetDuration = (ms: number, exact = true) => [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60].map(n => String(n).padStart(2, '0')).join(':') + (exact && ms % 1000 ? ',' + String(Math.floor(ms % 1000)).padStart(3,'0') : '');
export const sheetDate = (iso: string, locale: string, weekday = false) => new Intl.DateTimeFormat(locale, {
  timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric', ...(weekday ? {weekday: 'short'} as const : {}),
}).format(new Date(iso + 'T12:00:00Z'));
export const sheetStamp = (at: number, locale: string) => new Intl.DateTimeFormat(locale, {
  timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).format(at);
export const sheetTime = (at: number, locale: string) => new Intl.DateTimeFormat(locale, {
  timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'shortOffset', hourCycle: 'h23',
}).format(at);
export function movePeriod(iso: string, kind: PeriodKind, step: number) {
  const d = new Date(iso + 'T12:00:00Z');
  if (kind === 'week') d.setUTCDate(d.getUTCDate() + step * 7);
  else { d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + step); }
  return d.toISOString().slice(0, 10);
}
