import 'server-only';
import type { AccessPermission, AccessLocale } from '@/staff-access/access-contract';
import type { PeriodApproval, SheetMember, TimesheetView } from '@/shifts/timesheet-contract';
import type { HoursRow } from '@/shifts/control-contract';
import type { DataSettings } from '../config/data-settings';
import { many, one, type Sqlite } from '../customer-workspace/customer-repository';
import { openAccessDatabase, openReadonlyAccessDatabase } from '../database/access-database';
import { fail, keys, type Input } from '../processing/lot-request';
import { createStaffAccess } from '../staff-access/staff-access-service';
import { calendarPeriod, defaultAnchor, readPeriod } from './timesheet-ledger';
import { renderTimesheet } from './timesheet-pdf';

type Request = { settings:DataSettings; instance:string; token:string; clock?:number };
type Context = { db:Sqlite; actor:string; now:number; authorize:(p:AccessPermission)=>void };
function transaction<T>(request:Request, write:boolean, fn:(ctx:Context)=>T):T {
  const {settings,instance,token,clock}=request;
  const c=write?openAccessDatabase(settings):openReadonlyAccessDatabase(settings);
  try {
    const db=c.sqlite;
    const tx=db.transaction(()=>{
      const now=clock??Date.now();
      const auth=createStaffAccess(settings,{runtimeInstanceId:instance,now:()=>now});
      const authorize=(p:AccessPermission)=>auth.authorizeInTransaction(db,c.environment.datasetId,token,p);
      return fn({db,actor:authorize('shifts:self').employeeId,now,authorize});
    });
    return write?tx.immediate():tx.deferred();
  } finally {c.close();}
}
function member(db:Sqlite,id:string) {
  return one<SheetMember>(db,'SELECT id,display_name name,active FROM employee_accounts WHERE id=?',id)??fail('NOT_AVAILABLE');
}
function selection(ctx:Context, input:Input) {
  const id=input.employee??ctx.actor;
  if(typeof id!=='string') return fail('INVALID_INPUT');
  if(id!==ctx.actor) ctx.authorize('shifts:team');
  const {id:employeeId,name}=member(ctx.db,id);
  const period=calendarPeriod(input.kind,input.anchor??defaultAnchor(ctx.now));
  return {employee:{id:employeeId,name},period};
}
const common=['action','kind','employee','anchor'];
function resolved(ctx:Context,input:Input,asOf=ctx.now) {
  const {employee,period}=selection(ctx,input);
  return readPeriod(ctx.db,employee,period,asOf);
}
function approving(ctx:Context,input:Input) {
  ctx.authorize('shifts:review');
  const view=resolved(ctx,input);
  const latest=view.history[0];
  if(view.digest!==input.digest || (view.status!=='ready' && view.status!=='changed' && view.status!=='approved')) return fail('CONFLICT');
  if(latest && view.status==='approved' && latest.version===Number(input.version)+1) return {view,issue:latest,existing:true};
  if(view.status==='approved' || (latest?.version??0)!==input.version) return fail('CONFLICT');
  const issue:PeriodApproval={at:ctx.now,digest:view.digest,version:Number(input.version)+1,reviewer:member(ctx.db,ctx.actor).name};
  return {view,issue,existing:false};
}
export async function timesheetAction(settings:DataSettings,instance:string,token:string,input:Input,clock?:number) {
  const request={settings,instance,token,clock};
  if(input.action==='members') {
    keys(input,['action']);
    return transaction(request,false,ctx=>{
      ctx.authorize('shifts:team');
      return many<SheetMember>(ctx.db,'SELECT id,display_name name,active FROM employee_accounts ORDER BY active DESC,display_name,id');
    });
  }
  if(input.action==='hours') {
    // F74 §3.6: plan, fact and overtime by employee for the period; hours only, no money. Active employees and anyone with time in it.
    keys(input,['action','kind','anchor']);
    return transaction(request,false,ctx=>{
      ctx.authorize('shifts:review');
      const period=calendarPeriod(input.kind,input.anchor??defaultAnchor(ctx.now));
      return many<SheetMember>(ctx.db,'SELECT id,display_name name,active FROM employee_accounts ORDER BY display_name,id').map(person=>{
        const view=readPeriod(ctx.db,{id:person.id,name:person.name},period,ctx.now),c=view.control;
        const row:HoursRow={id:person.id,name:person.name,plannedMs:c?c.plannedMs:null,workMs:view.workMs,approvedMs:c?.approvedMs??0,rejectedMs:c?.rejectedMs??0,pendingMs:c?.pendingMs??0,status:view.status};
        return person.active||row.workMs>0?[row]:[];
      }).flat();
    });
  }
  if(input.action==='view') {
    keys(input,common);
    return transaction(request,false,ctx=>resolved(ctx,input));
  }
  if(input.action!=='approve') return fail('INVALID_INPUT');
  keys(input,[...common,'digest','version']);
  if(typeof input.digest!=='string'||!/^[0-9a-f]{64}$/.test(input.digest)||!Number.isSafeInteger(input.version)||Number(input.version)<0) return fail('INVALID_INPUT');
  const prepared=transaction(request,false,ctx=>approving(ctx,input));
  if(prepared.existing) return prepared.issue;
  const {view,issue}=prepared;
  // Font layout runs outside SQLite's write lock. The commit checks access, facts and edition again.
  const [de,ru]=await Promise.all([renderTimesheet(view,'de',issue),renderTimesheet(view,'ru',issue)]);
  return transaction(request,true,ctx=>{
    const current=approving(ctx,input);
    if(current.existing) return current.issue;
    if(current.issue.reviewer!==issue.reviewer) return fail('CONFLICT');
    const {history, ...snapshot}=view;
    const previousVersion=history[0]?.version??0;
    ctx.db.prepare(`INSERT INTO timesheet_approvals(employee_id,kind,period_start,version,reviewed_by,reviewer_name,approved_at,source_digest,snapshot_json,pdf_de,pdf_ru)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(view.employee.id,view.kind,view.first,previousVersion+1,ctx.actor,issue.reviewer,issue.at,issue.digest,JSON.stringify(snapshot),de,ru);
    return issue;
  });
}
function draft(ctx:Context,input:Input) {
  if(typeof input.asOf!=='number'||!Number.isSafeInteger(input.asOf)||input.asOf>ctx.now||ctx.now-input.asOf>86400000) return fail('CONFLICT');
  const view=resolved(ctx,input,input.asOf);
  if(view.digest!==input.digest) return fail('CONFLICT');
  return view;
}
export async function timesheetDownload(settings:DataSettings,instance:string,token:string,input:Input,clock?:number) {
  const request={settings,instance,token,clock};
  const locale=input.locale;
  if(locale!=='de'&&locale!=='ru') return fail('INVALID_INPUT');
  function filename(view:Pick<TimesheetView,'kind'|'first'>,edition:string,lang:AccessLocale) {
    return 'ReSchuhe-'+view.kind+'-'+view.first+'-'+edition+'-'+lang+'.pdf';
  }
  if(input.action==='archive') {
    keys(input,[...common,'version','locale']);
    if(!Number.isSafeInteger(input.version)||Number(input.version)<1) return fail('INVALID_INPUT');
    return transaction(request,false,ctx=>{
      const {employee,period}=selection(ctx,input);
      const column=locale==='ru'?'pdf_ru':'pdf_de';
      const row=one<{bytes:Buffer}>(ctx.db,`SELECT ${column} bytes FROM timesheet_approvals WHERE employee_id=? AND kind=? AND period_start=? AND version=?`,employee.id,period.kind,period.first,Number(input.version));
      if(!row) return fail('NOT_AVAILABLE');
      return {bytes:row.bytes,filename:filename(period,'v'+input.version,locale)};
    });
  }
  if(input.action!=='draft') return fail('INVALID_INPUT');
  keys(input,[...common,'digest','asOf','locale']);
  const view=transaction(request,false,ctx=>draft(ctx,input));
  const bytes=await renderTimesheet(view,locale,null);
  transaction(request,false,ctx=>draft(ctx,input));
  return {bytes,filename:filename(view,'draft',locale)};
}
