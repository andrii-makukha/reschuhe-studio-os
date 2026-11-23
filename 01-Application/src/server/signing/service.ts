import 'server-only';
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {draftVersion,signingText,type Snapshot,type Signature,type Summary,type Purpose,type Saved} from '@/signing/document';
import {openAccessDatabase,openReadonlyAccessDatabase} from '../database/access-database';
import {createStaffAccess} from '../staff-access/staff-access-service';
import type {DataSettings} from '../config/data-settings';
import {one,many,accountSelect,type AccountRow} from '../customer-workspace/customer-repository';
import {fail,uuid,keys,type Input} from '../processing/lot-request';

const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const uid=(v:unknown)=>typeof v==='string'&&uuid.test(v)?v:fail('INVALID_INPUT');
const tokenHash=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)?hash(v):fail('INVALID_INPUT');
function signature(input:unknown):Signature {
 if(!input||Array.isArray(input)||typeof input!=='object')return fail('INVALID_INPUT');
 const v=input as Input;keys(v,['name','accepted','evidence','marketing','signedAt','strokes']);
 if(typeof v.name!=='string'||!v.name.trim()||v.name.length>100||/[\p{Cc}\p{Cs}]/u.test(v.name)||v.accepted!==true||
   typeof v.evidence!=='boolean'||typeof v.marketing!=='boolean'||typeof v.signedAt!=='number'||!Number.isSafeInteger(v.signedAt)||v.signedAt<1||v.signedAt>8640000000000000)return fail('INVALID_INPUT');
 if(!Array.isArray(v.strokes)||!v.strokes.length||v.strokes.length>60)return fail('INVALID_INPUT');
 let points=0,moved=false;
 const strokes=v.strokes.map((s:unknown)=>{
   if(!Array.isArray(s)||!s.length)return fail('INVALID_INPUT');
   return s.map((p:unknown,i:number):[number,number]=>{
     if(++points>900||!Array.isArray(p)||p.length!==2||!p.every(n=>Number.isInteger(n)&&n>=0&&n<=1000)||p[1]>300)return fail('INVALID_INPUT');
     if(i&&(s[0][0]!==p[0]||s[0][1]!==p[1]))moved=true;
     return [p[0],p[1]];
   });
 });
 if(!moved)return fail('INVALID_INPUT');
 return {name:v.name.trim(),accepted:true,evidence:v.evidence,marketing:v.marketing,signedAt:v.signedAt,strokes};
}
interface Issue {id:string;token_hash:string;document_hash:string;snapshot:string;expires_at:number;issuer:string}
export function signingAction(settings:DataSettings,instance:string,token:string,input:Input){
 const op=input.action,read=op==='get'||op==='list';
 if(!read&&op!=='issue'&&op!=='receive'&&op!=='withdraw')return fail('INVALID_INPUT');
 const accountId=uid(input.accountId),c=read?openReadonlyAccessDatabase(settings):openAccessDatabase(settings);
 try{
  const db=c.sqlite,tx=db.transaction(()=>{
   const auth=createStaffAccess(settings,{runtimeInstanceId:instance});
   const authorize=(permission:Parameters<typeof auth.authorizeInTransaction>[3])=>auth.authorizeInTransaction(db,c.environment.datasetId,token,permission);
   authorize('orders:read');
   const a=one<AccountRow>(db,accountSelect+' WHERE a.id=?',accountId);
   if(!a)return fail('NOT_AVAILABLE');
   const actor=authorize(a.kind==='B2C'?(read?'customers:read':'customers:update'):(read?'organizations:read':'organizations:update')).employeeId;
   if(op==='list'){keys(input,['action','accountId']);return many<Summary>(db,`SELECT i.id,json_extract(i.snapshot,'$.version') version,d.received_at receivedAt
    FROM signing_issues i JOIN signed_customer_documents d ON d.issue_id=i.id WHERE i.account_id=? ORDER BY d.received_at DESC,i.id`,accountId);}
   const id=uid(input.id),now=Date.now();
   const issue=one<Issue>(db,'SELECT * FROM signing_issues WHERE id=? AND account_id=?',id,accountId);
   if(op==='issue'){
    keys(input,['action','accountId','id','token','locale']);
    const key=tokenHash(input.token),locale=input.locale;
    if(locale!=='de'&&locale!=='ru')return fail('INVALID_INPUT');
    if(a.status!=='active')return fail('ARCHIVED');
    if(issue){
      const snapshot=JSON.parse(issue.snapshot) as Snapshot;
      if(issue.issuer!==actor||issue.token_hash!==key||snapshot.locale!==locale||issue.expires_at<=now)return fail('CONFLICT');
      return {snapshot,digest:issue.document_hash,expiresAt:issue.expires_at};
    }
    if(one(db,'SELECT 1 FROM signing_issues WHERE id=?',id))return fail('CONFLICT');
    const snapshot:Snapshot={id,number:a.display_number,customer:(a.kind==='B2C'?a.private_name:a.organization_name)!,version:draftVersion,locale,text:signingText[locale]};
    const serialized=JSON.stringify(snapshot),digest=hash(serialized),expiresAt=now+86400000;
    db.prepare('INSERT INTO signing_issues VALUES(?,?,?,?,?,?,?,?)').run(id,accountId,actor,now,expiresAt,key,digest,serialized);
    return {snapshot,digest,expiresAt};
   }
   if(!issue)return fail('NOT_AVAILABLE');
   const saved=one<{signed_data:string;received_at:number}>(db,'SELECT * FROM signed_customer_documents WHERE issue_id=?',id);
   if(op==='receive'){
    keys(input,['action','accountId','id','mac','digest','signature','snapshot']);
    if(input.digest!==issue.document_hash||JSON.stringify(input.snapshot)!==issue.snapshot)return fail('CONFLICT');
    const signed=signature(input.signature);
    if(typeof input.mac!=='string'||!/^[a-f0-9]{64}$/.test(input.mac))return fail('INVALID_INPUT');
    const expected=createHmac('sha256',issue.token_hash).update(JSON.stringify(['reschuhe-signature-v1',id,issue.document_hash,signed.name,signed.accepted,signed.evidence,signed.marketing,signed.signedAt,signed.strokes])).digest();
    if(!timingSafeEqual(expected,Buffer.from(input.mac,'hex')))return fail('CONFLICT');
    const serialized=JSON.stringify(signed);
    if(saved){if(saved.signed_data!==serialized)return fail('CONFLICT');return {id};}
    if(issue.expires_at<=now||a.status!=='active')return fail('CONFLICT');
    db.prepare('INSERT INTO signed_customer_documents VALUES(?,?,?,?)').run(id,actor,now,serialized);return {id};
   }
   if(!saved)return fail('NOT_AVAILABLE');
   const data=JSON.parse(saved.signed_data) as Signature;
   if(op==='withdraw'){
     keys(input,['action','accountId','id','purpose']);
     const p=input.purpose;if((p!=='evidence'&&p!=='marketing')||!data[p])return fail('INVALID_INPUT');
     db.prepare('INSERT INTO customer_consent_withdrawals VALUES(?,?,?,?) ON CONFLICT(issue_id,purpose) DO NOTHING').run(id,p,actor,now);
     return {id};
   }
   keys(input,['action','accountId','id']);
   return {snapshot:JSON.parse(issue.snapshot),signature:data,receivedAt:saved.received_at,
     withdrawn:many<{purpose:Purpose}>(db,'SELECT purpose FROM customer_consent_withdrawals WHERE issue_id=? ORDER BY purpose',id).map(x=>x.purpose)} satisfies Saved;
  });
  return read?tx.deferred():tx.immediate();
 }finally{c.close();}
}
