import { describe, expect, it } from 'vitest';
import { defaultRateMap, defaultShelfCapacity, dueAt, euSize, shelfHasRoom, suggestedRate, suggestedShelf, validRateMap, validShelfCapacity, zoneForRate } from '@/intake/intake-rules';
import { berlinInstant, defaultWeekHours, type CalendarSettings } from '@/shifts/work-calendar';

// S11 / F65: the proposals of the one-screen intake (owner decisions 13.12.2026).
const calendar: CalendarSettings = { hours: [...defaultWeekHours.slice(0, 4), { start: 8 * 60, end: 14 * 60 }, null, null], holidays: { off: [], confirmed: [] }, closedDays: [] };
const at = (date: string, hour: number, minute = 0) => berlinInstant(date, hour * 60 + minute);

describe('due time', () => {
  it('is the next working day at the same time: Friday 14:00 becomes Monday 14:00', () => {
    expect(dueAt(at('2026-12-11', 14), calendar, 1)).toEqual({ date: '2026-12-14', minutes: 14 * 60, instant: at('2026-12-14', 14) });
  });
  it('is never later than the closing of that day, nor before its opening', () => {
    expect(dueAt(at('2026-12-10', 16, 30), calendar, 1)).toMatchObject({ date: '2026-12-11', minutes: 14 * 60 });
    expect(dueAt(at('2026-12-09', 7, 15), calendar, 1)).toMatchObject({ date: '2026-12-10', minutes: 8 * 60 });
  });
  it('skips holidays and closed days, and counts the service days of the setting', () => {
    // 24.12 to 26.12 are days off in the default calendar of F74; the weekend follows.
    expect(dueAt(at('2026-12-23', 10), calendar, 1)).toMatchObject({ date: '2026-12-28', minutes: 10 * 60 });
    expect(dueAt(at('2026-12-23', 10), { ...calendar, holidays: { off: ['christmas-eve'], confirmed: [] } }, 1)).toMatchObject({ date: '2026-12-24' });
    expect(dueAt(at('2026-12-11', 10), { ...calendar, closedDays: [{ date: '2026-12-14', label: 'Inventur', end: null }] }, 1)).toMatchObject({ date: '2026-12-15' });
    expect(dueAt(at('2026-12-07', 10), calendar, 3)).toMatchObject({ date: '2026-12-10', minutes: 10 * 60 });
  });
});

describe('rate suggestion', () => {
  it('follows the mapping of the settings and proposes S for children sizes', () => {
    expect(suggestedRate('sneaker', 'EU 42', defaultRateMap)).toBe('M');
    expect(suggestedRate('boots', '43', defaultRateMap)).toBe('L');
    expect(suggestedRate('sneaker', '30', defaultRateMap)).toBe('S');
    expect(suggestedRate('boots', '29,5', defaultRateMap)).toBe('S');
    expect(suggestedRate('', '42', defaultRateMap)).toBeNull();
    expect(suggestedRate('sneaker', '42', { ...defaultRateMap, types: { ...defaultRateMap.types, sneaker: 'L' } })).toBe('L');
  });
  it('reads EU sizes only', () => {
    expect([euSize('EU 38,5'), euSize('42'), euSize('UK 8'), euSize('')]).toEqual([38.5, 42, null, null]);
  });
  it('accepts only complete mappings', () => {
    expect(validRateMap(defaultRateMap)).toBe(true);
    expect(validRateMap({ ...defaultRateMap, childMaxSize: 50 })).toBe(false);
    expect(validRateMap({ types: { sneaker: 'M' }, childMaxSize: 30 })).toBe(false);
    expect(validRateMap({ ...defaultRateMap, types: { ...defaultRateMap.types, sneaker: 'XL' } })).toBe(false);
  });
});

describe('shelf suggestion', () => {
  it('sends high shoes behind the counter and the others to the left', () => {
    expect([zoneForRate('L'), zoneForRate('M'), zoneForRate('S'), zoneForRate(null)]).toEqual(['B', 'A', 'A', 'A']);
  });
  it('prefers an empty shelf, keeps an order together and never proposes a full shelf', () => {
    expect(suggestedShelf('A', 1, {}, defaultShelfCapacity)).toBe('A-01');
    expect(suggestedShelf('A', 2, { 'A-01': 1 }, defaultShelfCapacity)).toBe('A-02');
    const full = Object.fromEntries(Array.from({ length: 15 }, (_, index) => [`A-${String(index + 1).padStart(2, '0')}`, 4]));
    expect(suggestedShelf('A', 1, full, defaultShelfCapacity)).toBeNull();
    expect(suggestedShelf('A', 1, { ...full, 'A-07': 3 }, defaultShelfCapacity)).toBe('A-07');
    expect(suggestedShelf('A', 2, { ...full, 'A-07': 3 }, defaultShelfCapacity)).toBeNull();
  });
  it('uses the capacity of each shelf and counts the pairs already placed in this intake', () => {
    expect(suggestedShelf('B', 1, {}, { standard: 4, shelves: { 'B-01': 0 } })).toBe('B-02');
    expect(suggestedShelf('A', 1, { 'A-01': 3 }, defaultShelfCapacity, { 'A-01': 1 })).toBe('A-02');
    expect(shelfHasRoom('A-01', 1, { 'A-01': 5 }, { standard: 4, shelves: { 'A-01': 6 } })).toBe(true);
    expect(shelfHasRoom('A-01', 2, { 'A-01': 5 }, { standard: 4, shelves: { 'A-01': 6 } })).toBe(false);
  });
  it('accepts capacities of known shelves only', () => {
    expect(validShelfCapacity(defaultShelfCapacity)).toBe(true);
    expect(validShelfCapacity({ standard: 0, shelves: {} })).toBe(false);
    expect(validShelfCapacity({ standard: 4, shelves: { 'Z-01': 2 } })).toBe(false);
    expect(validShelfCapacity({ standard: 4, shelves: { 'A-03': 51 } })).toBe(false);
  });
});
