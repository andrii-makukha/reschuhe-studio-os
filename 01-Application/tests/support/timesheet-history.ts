import { randomUUID } from 'node:crypto';
import { assertPrivateAccessStorage } from '../../src/server/config/data-environment';
import type { DataSettings } from '../../src/server/config/data-settings';
import { openAccessDatabase } from '../../src/server/database/access-database';
import type { ShiftAction } from '../../src/shifts/shift-contract';

// Synthetic clock punches only. The application still derives all effective intervals and period totals.
export function seedTimesheetHistory(settings:DataSettings, accounts:Record<string,{id:string}>) {
  assertPrivateAccessStorage(settings,'test');
  const c=openAccessDatabase(settings);
  try {
    c.sqlite.transaction(()=>{
      const add=c.sqlite.prepare('INSERT INTO shift_events(employee_id,version,shift_start,kind,occurred_at,command_id) VALUES(?,?,?,?,?,?)');
      function employee(id:string,events:[ShiftAction,string][]) {
        let first=0;
        events.forEach(([kind,time],i)=>{
          if(kind==='start') first=i+1;
          add.run(id,i+1,first,kind,Date.parse(time),randomUUID());
        });
      }
      employee(accounts.processing!.id,[
        ['start','2026-09-30T21:00Z'],['end','2026-09-30T23:00Z'],
        ['start','2026-10-19T07:00Z'],['break','2026-10-19T10:00Z'],['resume','2026-10-19T10:30Z'],['end','2026-10-19T15:30Z'],
        ['start','2026-10-20T08:00Z'],['end','2026-10-20T11:15Z'],['start','2026-10-20T12:00Z'],['end','2026-10-20T14:00Z'],
        ['start','2026-10-24T21:30Z'],['break','2026-10-24T23:00Z'],['resume','2026-10-24T23:15Z'],['end','2026-10-25T02:30Z'],
        ['start','2026-10-31T22:30Z'],['end','2026-11-01T00:30Z'],
      ]);
      // The Sunday/Monday split and a later pause must still block the previous period.
      employee(accounts.reception!.id,[['start','2026-10-25T22:30Z'],['break','2026-10-26T08:00Z']]);
    }).immediate();
  } finally {c.close();}
}
