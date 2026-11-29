import 'server-only';
import type {CostOrderOption,WorkerRate} from '@/costing/contract';
import type {DataSettings} from '../config/data-settings';
import {many,one,run} from '../customer-workspace/customer-repository';
import {openAccessDatabase,openReadonlyAccessDatabase} from '../database/access-database';
import {createStaffAccess} from '../staff-access/staff-access-service';
import {eligible} from '../processing/leaves';
import {fail,keys,uuid,type Input} from '../processing/lot-request';
import {currentOverheadPolicy, setOverheadPolicy} from './overhead';
import {costForOrder} from './order-cost';

export function costAction(settings:DataSettings,instance:string,token:string,input:Input,clock?:number){
  const write=input.action==='cost-rate' || input.action==='cost-set-overhead';
  const connection=write?openAccessDatabase(settings):openReadonlyAccessDatabase(settings);
  try{
    const db=connection.sqlite;
    const transaction=db.transaction(()=>{
      const now=clock??Date.now();
      const actor=createStaffAccess(settings,{runtimeInstanceId:instance,now:()=>now})
        .authorizeInTransaction(db,connection.environment.datasetId,token,'workspace:finance').employeeId;
      if (input.action === 'cost-overhead') {
        keys(input, ['action']);
        return { policy: currentOverheadPolicy(db) };
      }
      if (input.action === 'cost-set-overhead') return setOverheadPolicy(db, actor, now, input);
      if(input.action==='cost-order'){
        keys(input,['action','orderId','focusServiceId']);
        if(typeof input.orderId!=='string'||!uuid.test(input.orderId))return fail('INVALID_INPUT');
        if(input.focusServiceId!==undefined && (typeof input.focusServiceId!=='string'||!uuid.test(input.focusServiceId)))return fail('INVALID_INPUT');
        const cost = costForOrder(db,input.orderId);
        if(input.focusServiceId===undefined)return cost;
        const lines = many<{id:string}>(db,`SELECT l.id FROM commercial_acceptances a
          JOIN commercial_lines l ON l.draft_id=a.draft_id AND l.order_id=a.order_id
          WHERE a.order_id=? AND l.service_id=?`, input.orderId,input.focusServiceId);
        return {...cost, focusedLineIds: lines.map(line => line.id)};
      }
      if(input.action==='cost-orders'){
        keys(input,['action','query']);
        if(typeof input.query!=='string'||input.query.length>40)return fail('INVALID_INPUT');
        return many<CostOrderOption>(db,`SELECT id,display_number number FROM orders WHERE lifecycle='Accepted'
          AND instr(display_number,?)>0 ORDER BY registered_at DESC,display_number DESC LIMIT 25`,input.query.trim().toUpperCase());
      }
      if(input.action==='cost-workers'){
        keys(input,['action']);
        return many<WorkerRate>(db,`SELECT a.id,a.display_name name,r.hourly_cents cents,coalesce(r.version,0) version,r.starts_at since
          FROM employee_accounts a LEFT JOIN labor_rates r ON r.worker_id=a.id AND r.version=(SELECT max(version) FROM labor_rates WHERE worker_id=a.id)
          WHERE a.id IN (SELECT a.id`+eligible+') ORDER BY a.display_name,a.id');
      }
      keys(input,['action','commandId','workerId','expectedVersion','cents']);
      const {commandId,workerId,expectedVersion,cents}=input;
      if(!write||typeof commandId!=='string'||!uuid.test(commandId)||typeof workerId!=='string'||!uuid.test(workerId)
        ||typeof expectedVersion!=='number'||!Number.isSafeInteger(expectedVersion)||expectedVersion<0
        ||typeof cents!=='number'||!Number.isSafeInteger(cents)||cents<1||cents>1000000)return fail('INVALID_INPUT');
      const version=expectedVersion+1;
      const prior=one<{worker_id:string;actor_id:string;version:number;hourly_cents:number}>(db,'SELECT worker_id,actor_id,version,hourly_cents FROM labor_rates WHERE id=?',commandId);
      if(prior){
        if(prior.worker_id!==workerId||prior.actor_id!==actor||prior.hourly_cents!==cents||prior.version!==version)return fail('CONFLICT');
      }else{
        if(!one(db,'SELECT 1'+eligible+' AND a.id=?',workerId))return fail('INVALID_TARGET');
        const head=one<{version:number;starts_at:number}>(db,'SELECT version,starts_at FROM labor_rates WHERE worker_id=? ORDER BY version DESC LIMIT 1',workerId);
        if((head?.version??0)!==expectedVersion)return fail('CONFLICT');
        if(head&&head.starts_at>now)return fail('CLOCK_CONFLICT');
        run(db,'INSERT INTO labor_rates(id,worker_id,version,hourly_cents,starts_at,actor_id) VALUES(?,?,?,?,?,?)',commandId,workerId,version,cents,now,actor);
      }
      return {action:input.action,commandId,workerId,version};
    });
    return write?transaction.immediate():transaction.deferred();
  }finally{connection.close();}
}
