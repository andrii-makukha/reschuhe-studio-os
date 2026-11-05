import 'server-only';
import { getDataSettings } from '@/server/config/data-settings';
import { getAccessRuntime } from '@/server/staff-access-http/request-guards';
import { createOrderPricing } from '@/server/service-pricing/pricing-service';
export function servicePricingRuntime(){const launch=getAccessRuntime();return{...launch,service:createOrderPricing(getDataSettings(),{runtimeInstanceId:launch.instanceId})};}
