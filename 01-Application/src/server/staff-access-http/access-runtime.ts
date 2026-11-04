import 'server-only';
import { getDataSettings } from '@/server/config/data-settings';
import { createStaffAccess } from '@/server/staff-access/staff-access-service';
import { getAccessRuntime } from './request-guards';
export function staffAccessRuntime() {
  const runtime = getAccessRuntime();
  return { ...runtime, service: createStaffAccess(getDataSettings(), { runtimeInstanceId: runtime.instanceId }) };
}
