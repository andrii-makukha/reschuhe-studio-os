import 'server-only';
import { getDataSettings } from '../config/data-settings';
import { openAccessDatabase } from '../database/access-database';
import { closeDueShifts } from './control';

// F74 §3.3: shifts close at their planned end while the application runs; reads of shifts catch up after the Mac was off.
export function startShiftControlWorker() {
  const runtime = globalThis as typeof globalThis & { rsShiftControlTimer?: NodeJS.Timeout };
  if (runtime.rsShiftControlTimer) return;
  const settings = getDataSettings();
  const pass = () => {
    try {
      const connection = openAccessDatabase(settings);
      try { connection.sqlite.transaction(() => closeDueShifts(connection.sqlite, Date.now())).immediate(); } finally { connection.close(); }
    } catch {
      // A locked or temporarily unavailable database is tried again on the next pass; reads of shifts also close what is due.
    }
  };
  runtime.rsShiftControlTimer = setInterval(pass, 60_000);
  runtime.rsShiftControlTimer.unref();
  pass();
}
