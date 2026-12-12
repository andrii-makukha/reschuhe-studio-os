import { berlinDate, berlinDayBounds } from './berlin-calendar';

/**
 * F74: the studio's working calendar. Bavarian public holidays (Rosenheim) are computed, not listed: fixed dates plus
 * the movable feasts from Easter Sunday (Gauss/Meeus algorithm). 24.12 and 31.12 are not public holidays but the
 * studio is closed by default (owner decision 11.12.2026). Times are minutes after Berlin midnight.
 */
export const holidayCodes = ['new-year', 'epiphany', 'good-friday', 'easter-monday', 'labour-day', 'ascension', 'whit-monday', 'corpus-christi',
  'assumption', 'unity-day', 'all-saints', 'christmas-day', 'boxing-day', 'christmas-eve', 'new-years-eve'] as const;
export type HolidayCode = typeof holidayCodes[number];
/** Not public holidays: the studio is closed on them by default and can open or shorten them. */
export const unofficialHolidays: readonly HolidayCode[] = ['christmas-eve', 'new-years-eve'];

export interface DayHours { readonly start: number; readonly end: number }
/** Monday first, seven entries; null is "not a working day". */
export type WeekHours = readonly (DayHours | null)[];
export interface HolidaySettings { readonly off: readonly HolidayCode[]; readonly confirmed: readonly number[] }
/** A date the studio closes (end null) or closes early (end in minutes). Overrides the week and the holidays. */
export interface ClosedDay { readonly date: string; readonly label: string; readonly end: number | null }
export interface CalendarSettings { readonly hours: WeekHours; readonly holidays: HolidaySettings; readonly closedDays: readonly ClosedDay[] }

export const MINUTES_PER_DAY = 1440;
export const defaultWeekHours: WeekHours = [...Array.from({ length: 5 }, () => ({ start: 8 * 60, end: 17 * 60 })), null, null];

/** Easter Sunday (Gregorian) as YYYY-MM-DD. */
export function easterSunday(year: number): string {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
const shift = (date: string, days: number) => new Date(Date.parse(date + 'T00:00:00Z') + days * 86_400_000).toISOString().slice(0, 10);

/** Every holiday of the year with its date, whether the leadership switched it off, and whether it is official. */
export function holidaysOf(year: number, settings: HolidaySettings = { off: [], confirmed: [] }) {
  const easter = easterSunday(year), fixed = (month: number, day: number) => `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const dates: Record<HolidayCode, string> = {
    'new-year': fixed(1, 1), epiphany: fixed(1, 6), 'good-friday': shift(easter, -2), 'easter-monday': shift(easter, 1), 'labour-day': fixed(5, 1),
    ascension: shift(easter, 39), 'whit-monday': shift(easter, 50), 'corpus-christi': shift(easter, 60), assumption: fixed(8, 15), 'unity-day': fixed(10, 3),
    'all-saints': fixed(11, 1), 'christmas-eve': fixed(12, 24), 'christmas-day': fixed(12, 25), 'boxing-day': fixed(12, 26), 'new-years-eve': fixed(12, 31),
  };
  return holidayCodes.map(code => ({ code, date: dates[code], official: !unofficialHolidays.includes(code), on: !settings.off.includes(code) }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export type DayRule =
  | { readonly kind: 'workday'; readonly start: number; readonly end: number; readonly shortened: boolean }
  | { readonly kind: 'off'; readonly why: 'weekend' | 'holiday' | 'closed'; readonly holiday?: HolidayCode; readonly label?: string };

/** What the studio's calendar says about one Berlin date. */
export function dayRule(date: string, settings: CalendarSettings): DayRule {
  const weekday = (new Date(Date.parse(date + 'T00:00:00Z')).getUTCDay() + 6) % 7, hours = settings.hours[weekday] ?? null;
  const closed = settings.closedDays.find(day => day.date === date);
  if (closed) {
    if (closed.end === null) return { kind: 'off', why: 'closed', label: closed.label };
    // A shortened day keeps the usual start; on a day without hours it starts at the Monday start.
    const start = hours?.start ?? settings.hours.find(Boolean)?.start ?? 8 * 60;
    if (closed.end > start) return { kind: 'workday', start, end: closed.end, shortened: true };
    return { kind: 'off', why: 'closed', label: closed.label };
  }
  const holiday = holidaysOf(Number(date.slice(0, 4)), settings.holidays).find(item => item.date === date && item.on);
  if (holiday) return { kind: 'off', why: 'holiday', holiday: holiday.code };
  if (!hours) return { kind: 'off', why: 'weekend' };
  return { kind: 'workday', start: hours.start, end: hours.end, shortened: false };
}

/** The instant of a Berlin wall-clock time; correct on both clock-change days. */
export function berlinInstant(date: string, minutes: number): number {
  const [midnight, next] = berlinDayBounds(date);
  // Walk from midnight by wall-clock minutes: on clock-change days the day is 23 or 25 hours long.
  let at = midnight + minutes * 60_000;
  for (let step = 0; step < 2; step++) {
    const wall = wallMinutes(at), dayOffset = berlinDate(at) === date ? 0 : berlinDate(at) > date ? MINUTES_PER_DAY : -MINUTES_PER_DAY;
    at += (minutes - (wall + dayOffset)) * 60_000;
  }
  return Math.min(Math.max(at, midnight), next - 1);
}
const wallFormat = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export function wallMinutes(instant: number): number {
  const [hour, minute] = wallFormat.format(instant).split(':').map(Number);
  return hour! * 60 + minute!;
}
/** 23:59 of the Berlin day of an instant: the latest end of any shift or overtime that day. */
export const dayLimit = (instant: number) => berlinInstant(berlinDate(instant), MINUTES_PER_DAY - 1);

export type PlannedWindow =
  | { readonly kind: 'workday'; readonly day: string; readonly start: number; readonly end: number }
  | { readonly kind: 'off-hours'; readonly day: string; readonly rule: DayRule };

/** The planned window of a shift started at this instant (§3.1): the day's hours, or "outside working hours". */
export function plannedWindow(at: number, settings: CalendarSettings): PlannedWindow {
  const day = berlinDate(at), rule = dayRule(day, settings);
  if (rule.kind === 'off') return { kind: 'off-hours', day, rule };
  const start = berlinInstant(day, rule.start), end = berlinInstant(day, rule.end);
  return at >= end ? { kind: 'off-hours', day, rule } : { kind: 'workday', day, start, end };
}
