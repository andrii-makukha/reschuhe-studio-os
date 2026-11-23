import { expect,it } from 'vitest';
import { photoReviewDay } from '../../src/passport/retention-review';

it.each([
 ['2026-03-28T23:30:00Z','2026-06-27'],
 ['2026-10-24T22:30:00Z','2027-01-23'],
 ['2023-12-01T12:00:00Z','2024-02-29']
])('uses the Berlin handover day and adds 90 calendar days for %s',(handover,expected)=>{
 expect(photoReviewDay(Date.parse(handover!))).toBe(expected);
});
