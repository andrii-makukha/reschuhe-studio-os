import nextEnvironment from '@next/env';
import Database from 'better-sqlite3';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { getDataSettings, type DataSettings } from '../src/server/config/data-settings';
import { upgradeProcessing } from './upgrade-processing';

// Schema 40 -> 41 (S11 / F74): shift control. Run on the studio's main database only together with the owner
// (owner decision 11.12.2026). Refuses while any shift is open: a shift started under schema 40 has no planned window.
export interface OpenShift { name: string; since: number }
export class OpenShiftsError extends Error {
  constructor(readonly shifts: OpenShift[]) { super('OPEN_SHIFTS'); }
}
export function openShifts(settings: DataSettings): OpenShift[] {
  const db = new Database(settings.databasePath, { readonly: true, fileMustExist: true });
  try {
    return db.prepare<[], OpenShift>(`SELECT a.display_name name,s.at since FROM employee_accounts a
      JOIN effective_shift_marks h ON h.employee_id=a.id AND (h.version,h.position)=(SELECT version,position FROM effective_shift_marks WHERE employee_id=a.id ORDER BY version DESC,position DESC LIMIT 1)
      JOIN effective_shift_marks s ON s.employee_id=h.employee_id AND s.first=h.first AND s.action='start'
      WHERE h.action<>'end' ORDER BY s.at,a.display_name`).all();
  } finally { db.close(); }
}
export async function upgradeShiftControl(settings: DataSettings, kind: 'development' | 'test') {
  const open = openShifts(settings);
  if (open.length) throw new OpenShiftsError(open);
  return upgradeProcessing(settings, kind, 40);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try {
    if (process.argv.length !== 2) throw Error('NO_ARGUMENTS');
    nextEnvironment.loadEnvConfig(process.cwd());
    console.info(JSON.stringify(await upgradeShiftControl(getDataSettings(), 'development')));
  } catch (error) {
    if (error instanceof OpenShiftsError) {
      const time = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' });
      console.error('Schichten sind noch offen. Bitte zuerst schließen, dann erneut starten. / Смены ещё открыты. Сначала закройте их, затем запустите снова.');
      for (const shift of error.shifts) console.error(`- ${shift.name}: ${time.format(shift.since)}`);
    } else console.error('Shift control upgrade could not be verified. Inspect the backup before retrying.');
    process.exitCode = 1;
  }
}
