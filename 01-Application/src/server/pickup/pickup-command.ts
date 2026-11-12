import type { PickupReceipt } from '@/pickup/pickup-contract';
import { PRICING_REPLAY_MS } from '@/service-pricing/pricing-contract';
import { one, run, type Sqlite } from '../customer-workspace/customer-repository';
import { fail } from '../processing/lot-request';

export function priorPickupCommand(db:Sqlite, actor:string, id:string, fingerprint:string, now:number) {
  const prior=one<{fingerprint:string;result_json:string;occurred_at:number}>(db,
    'SELECT fingerprint,result_json,occurred_at FROM pickup_commands WHERE actor_id=? AND command_id=?',actor,id);
  if(!prior) return null;
  if(prior.fingerprint!==fingerprint) return fail('CONFLICT');
  if(now<prior.occurred_at || now-prior.occurred_at>=PRICING_REPLAY_MS) return fail('COMMAND_EXPIRED');
  return JSON.parse(prior.result_json) as PickupReceipt;
}

export function savePickupCommand(db:Sqlite,actor:string,fingerprint:string,now:number,receipt:PickupReceipt) {
  run(db,'INSERT INTO pickup_commands(actor_id,command_id,fingerprint,result_json,occurred_at) VALUES(?,?,?,?,?)',
    actor,receipt.commandId,fingerprint,JSON.stringify(receipt),now);
  return receipt;
}
