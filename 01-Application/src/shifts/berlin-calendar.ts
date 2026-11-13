const dayFormat = new Intl.DateTimeFormat('en-CA', {timeZone:'Europe/Berlin', year:'numeric', month:'2-digit', day:'2-digit'});
export const berlinDate = (instant: number) => dayFormat.format(instant);
function midnight(iso: string) {
  // Local midnight in Berlin exists on both clock-change days. Find its UTC instant without assuming a fixed offset.
  const anchor = Date.parse(iso+'T00:00:00Z');
  let low = anchor - 24*3600000, high = anchor + 24*3600000;
  while (high-low>1) { const mid = low+Math.floor((high-low)/2); if (berlinDate(mid)<iso) low=mid; else high=mid; }
  return high;
}
export function berlinDayBounds(date: string) {
  const anchor=Date.parse(date+'T00:00:00Z');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||date<'2000-01-01'||date>'2199-12-31'||
    !Number.isFinite(anchor)||new Date(anchor).toISOString().slice(0,10)!==date)throw new RangeError('Invalid Berlin date');
  return [midnight(date),midnight(new Date(anchor+86400000).toISOString().slice(0,10))] as const;
}
