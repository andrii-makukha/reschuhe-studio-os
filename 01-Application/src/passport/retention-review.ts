import { berlinDate } from '@/shifts/berlin-calendar';

// Provisional operating intervals. Only the photo review is calculated from a visit event.
export const retentionReview = { photoDays:90, orderMonths:12, correspondenceDays:90, backupDays:30 } as const;

export function photoReviewDay(handedOverAt:number):string {
  const day=new Date(berlinDate(handedOverAt)+'T12:00:00Z');
  day.setUTCDate(day.getUTCDate()+retentionReview.photoDays);
  return day.toISOString().slice(0,10);
}
