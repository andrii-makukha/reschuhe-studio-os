import { german } from '@/localization/dictionaries/german';
import { russian } from '@/localization/dictionaries/russian';
import type { PlanLine, SheetMark } from './control-contract';
import { sheetDuration } from './timesheet-contract';
import { timesheetText } from './timesheet-text';

const clock = (at: number, locale: string) => new Intl.DateTimeFormat(locale, { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at);
/** One F74 timesheet row as text, the same on screen and in the PDF (§3.6). */
export function markText(mark: SheetMark, locale: 'de' | 'ru') {
  const m = timesheetText[locale], dictionary = locale === 'ru' ? russian : german;
  const holiday = mark.kind === 'holiday' && mark.label ? (dictionary as Record<string, string>)['holiday_' + mark.label.replace(/-/g, '_')] ?? mark.label : null;
  const name = holiday ?? (mark.kind === 'closed' && mark.label ? m.mark_closed + ' · ' + mark.label : m[`mark_${mark.kind}`]);
  const span = mark.from !== null && mark.until !== null ? clock(mark.from, locale) + '–' + clock(mark.until, locale) : mark.until !== null ? clock(mark.until, locale) : '';
  return [name, span, mark.status ? m[`status_${mark.status}`] : '', mark.ms ? sheetDuration(mark.ms, false) : ''].filter(Boolean).join(' · ');
}
const wall = (minutes: number) => String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
/** "Plan 08:00–17:00, break 60 min, planned time 8 h" for one planned day pattern of the period (owner decision 13.12.2026). */
export function planText(line: PlanLine, locale: 'de' | 'ru') {
  const m = timesheetText[locale], minutes = Math.round(line.ms / 60_000), h = Math.floor(minutes / 60), rest = minutes % 60;
  const target = h + ' ' + m.hours + (rest ? ' ' + rest + ' ' + m.minutes : '');
  return m.planned + ' ' + wall(line.start) + '–' + wall(line.end) + ', ' + m.planBreak + ' ' + line.breakMinutes + ' ' + m.minutes + ', ' + m.planTarget + ' ' + target
    + (line.days > 1 ? ' · ' + line.days + ' ' + m.planDays : '');
}
