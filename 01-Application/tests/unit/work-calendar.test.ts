import { describe, expect, it } from 'vitest';
import { berlinInstant, dayLimit, dayRule, defaultWeekHours, easterSunday, holidaysOf, plannedWindow, type CalendarSettings } from '../../src/shifts/work-calendar';

// F74 §10: Bavarian holidays for Rosenheim, the week schedule, closed and shortened days, Berlin clock changes.
const settings: CalendarSettings = { hours: defaultWeekHours, holidays: { off: [], confirmed: [] }, closedDays: [] };
const on = (year: number) => holidaysOf(year).filter(item => item.on).map(item => item.date);

describe('Bavarian calendar', () => {
  it('computes Easter and the movable feasts for 2026-2030', () => {
    expect([2026, 2027, 2028, 2029, 2030].map(easterSunday)).toEqual(['2026-04-05', '2027-03-28', '2028-04-16', '2029-04-01', '2030-04-21']);
    const year = Object.fromEntries(holidaysOf(2027).map(item => [item.code, item.date]));
    expect(year).toMatchObject({ 'good-friday': '2027-03-26', 'easter-monday': '2027-03-29', ascension: '2027-05-06', 'whit-monday': '2027-05-17', 'corpus-christi': '2027-05-27' });
  });

  it('has the 13 official holidays, Assumption on, Augsburg peace day and Buss- und Bettag off, 24.12 and 31.12 closed', () => {
    const list = holidaysOf(2027);
    expect(list.filter(item => item.official)).toHaveLength(13);
    expect(on(2027)).toEqual(expect.arrayContaining(['2027-08-15', '2027-12-24', '2027-12-31']));
    expect(on(2027)).not.toContain('2027-08-08');
    expect(on(2027)).not.toContain('2027-11-17');
    expect(list.filter(item => !item.official).map(item => item.date)).toEqual(['2027-12-24', '2027-12-31']);
    expect(dayRule('2027-12-24', settings)).toEqual({ kind: 'off', why: 'holiday', holiday: 'christmas-eve' });
  });

  it('lets the leadership switch Assumption off and open or shorten 24.12', () => {
    const own: CalendarSettings = { ...settings, holidays: { off: ['assumption', 'christmas-eve'], confirmed: [] }, closedDays: [{ date: '2028-12-29', label: 'TEST Betriebsferien', end: null }, { date: '2027-12-31', label: 'TEST kurz', end: 12 * 60 }] };
    expect(dayRule('2028-08-15', own)).toMatchObject({ kind: 'workday' });
    expect(dayRule('2027-12-24', own)).toEqual({ kind: 'workday', start: 480, end: 1020, shortened: false });
    expect(dayRule('2027-12-31', own)).toEqual({ kind: 'workday', start: 480, end: 720, shortened: true });
    expect(dayRule('2028-12-29', own)).toEqual({ kind: 'off', why: 'closed', label: 'TEST Betriebsferien' });
  });

  it('treats 06.01.2027 (Wednesday) as a holiday and a weekend as not a working day', () => {
    expect(dayRule('2027-01-06', settings)).toEqual({ kind: 'off', why: 'holiday', holiday: 'epiphany' });
    expect(dayRule('2027-01-09', settings)).toEqual({ kind: 'off', why: 'weekend' });
    expect(dayRule('2027-01-07', settings)).toEqual({ kind: 'workday', start: 480, end: 1020, shortened: false });
  });
});

describe('planned window', () => {
  it('uses Berlin wall-clock time on both clock-change days', () => {
    expect(new Date(berlinInstant('2027-03-29', 17 * 60)).toISOString()).toBe('2027-03-29T15:00:00.000Z');
    expect(new Date(berlinInstant('2027-03-26', 17 * 60)).toISOString()).toBe('2027-03-26T16:00:00.000Z');
    const summer: CalendarSettings = { ...settings, holidays: { off: ['easter-monday'], confirmed: [] }, hours: Array.from({ length: 7 }, () => ({ start: 60, end: 23 * 60 })) };
    expect(new Date(berlinInstant('2027-03-28', 3 * 60)).toISOString()).toBe('2027-03-28T01:00:00.000Z');
    expect(new Date(berlinInstant('2027-10-31', 3 * 60)).toISOString()).toBe('2027-10-31T02:00:00.000Z');
    expect(plannedWindow(Date.parse('2027-03-28T00:30:00Z'), summer)).toMatchObject({ kind: 'workday', start: Date.parse('2027-03-28T00:00:00Z'), end: Date.parse('2027-03-28T21:00:00Z') });
    expect(new Date(dayLimit(Date.parse('2027-10-31T12:00:00Z'))).toISOString()).toBe('2027-10-31T22:59:00.000Z');
  });

  it('is a workday window before the end and "outside working hours" after it, on a holiday or at the weekend', () => {
    expect(plannedWindow(Date.parse('2027-01-04T06:30:00Z'), settings)).toEqual({ kind: 'workday', day: '2027-01-04', start: Date.parse('2027-01-04T07:00:00Z'), end: Date.parse('2027-01-04T16:00:00Z') });
    expect(plannedWindow(Date.parse('2027-01-04T16:00:00Z'), settings)).toMatchObject({ kind: 'off-hours', day: '2027-01-04' });
    expect(plannedWindow(Date.parse('2027-01-06T09:00:00Z'), settings)).toMatchObject({ kind: 'off-hours', rule: { why: 'holiday' } });
    expect(plannedWindow(Date.parse('2027-01-09T09:00:00Z'), settings)).toMatchObject({ kind: 'off-hours', rule: { why: 'weekend' } });
  });
});
