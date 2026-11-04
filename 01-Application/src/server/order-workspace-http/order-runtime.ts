import 'server-only';
import { getDataSettings } from '@/server/config/data-settings';
import { getAccessRuntime } from '@/server/staff-access-http/request-guards';
import { createOrderWorkspace } from '@/server/order-workspace/order-service';
export function orderWorkspaceRuntime(){
 const launch=getAccessRuntime();
 return{...launch,service:createOrderWorkspace(getDataSettings(),{runtimeInstanceId:launch.instanceId})};
}
