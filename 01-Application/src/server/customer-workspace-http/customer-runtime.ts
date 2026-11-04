import 'server-only';
import { getDataSettings } from '@/server/config/data-settings';
import { getAccessRuntime } from '@/server/staff-access-http/request-guards';
import { createCustomerWorkspace } from '@/server/customer-workspace/customer-service';
export function customerWorkspaceRuntime(){
  const launch=getAccessRuntime();
  return{...launch,service:createCustomerWorkspace(getDataSettings(),{runtimeInstanceId:launch.instanceId})};
}
