import 'server-only';
import {getDataSettings} from '../config/data-settings';
import {getAccessRuntime} from '../staff-access-http/request-guards';
import {drainPickupMail} from './pickup-delivery';

// The queue lives in SQLite. Wake immediately after QC and recover unclaimed work on startup.
export function startPickupMailWorker() {
  const runtime=globalThis as typeof globalThis&{rsPickupMailTimer?:NodeJS.Timeout};
  if(runtime.rsPickupMailTimer)return;
  const settings=getDataSettings(),{instanceId}=getAccessRuntime();
  const wake=()=>{void drainPickupMail(settings,instanceId).catch(()=>{
    // A locked or temporarily unavailable database keeps its queued rows for the next pass.
  });};
  runtime.rsPickupMailTimer=setInterval(wake,60000);
  runtime.rsPickupMailTimer.unref();
  wake();
}
