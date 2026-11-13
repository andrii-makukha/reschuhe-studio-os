import { requirePageAccess } from '@/server/staff-access-http/page-access';
import { TimesheetWorkspace } from '@/shifts/timesheet-workspace';
export default async function TimesheetPage() {
  await requirePageAccess('shifts:self');
  return <TimesheetWorkspace/>;
}
