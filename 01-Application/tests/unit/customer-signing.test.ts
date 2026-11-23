import {createHash,createHmac,randomBytes,randomUUID} from 'node:crypto';
import {expect,it} from 'vitest';
import {createAccessTestRoot} from '../support/access-test-root';
import {createStaffAccess} from '../../src/server/staff-access/staff-access-service';
import {createCustomerWorkspace} from '../../src/server/customer-workspace/customer-service';
import {signingAction} from '../../src/server/signing/service';
import {openAccessDatabase} from '../../src/server/database/access-database';
import type {Issued,Saved} from '../../src/signing/document';

it('binds the issued text, rejects invalid ink, accepts two refusals and preserves the original after profile edits',async()=>{
 const f=createAccessTestRoot();
 try{
  const instance=randomUUID(),options={runtimeInstanceId:instance},auth=createStaffAccess(f.settings,options);
  const password=randomBytes(32).toString('hex');
  await auth.bootstrapAdministrator({login:'tester',displayName:'TEST',roles:['Admin','Management'],locale:'de',password});
  const {token}=await auth.login({login:'tester',password});
  const customers=createCustomerWorkspace(f.settings,options);
  const customer=customers.createPrivateCustomer(token,{commandId:randomUUID(),displayName:'TEST Alt'});
  const call=(body:Record<string,unknown>)=>signingAction(f.settings,instance,token,{accountId:customer.accountId,...body});
  const id=randomUUID(),secret=randomBytes(32).toString('hex'),issue={action:'issue',id,token:secret,locale:'de'};
  const issued=call(issue) as Issued;expect(call(issue)).toEqual(issued);
  const signature={accepted:true,evidence:false,marketing:false,name:'TEST Nina',signedAt:Date.now(),strokes:[[[10,20],[12,40]]]};
  const sign=(doc:string,digest:string)=>createHmac('sha256',createHash('sha256').update(secret).digest('hex')).update(JSON.stringify(['reschuhe-signature-v1',doc,digest,signature.name,signature.accepted,signature.evidence,signature.marketing,signature.signedAt,signature.strokes])).digest('hex');
  const result={action:'receive',id,mac:sign(id,issued.digest),digest:issued.digest,snapshot:issued.snapshot,signature};
  expect(()=>call({...result,signature:{...signature,strokes:[[[10,20],[10,20]]]}})).toThrow('INVALID_INPUT');
  expect(()=>call({...result,signature:{...signature,accepted:false}})).toThrow('INVALID_INPUT');
  expect(()=>call({...result,mac:randomBytes(32).toString('hex')})).toThrow('CONFLICT');
  const later=call({...issue,id:randomUUID()}) as Issued;
  // A still-valid staff login after the packet's deadline cannot record the expired handoff.
  const c=openAccessDatabase(f.settings);
  try{
   expect(()=>c.sqlite.prepare('UPDATE signing_issues SET snapshot=? WHERE id=?').run('{}',id)).toThrow('IMMUTABLE');
   // A separate issue uses a real, already expired timestamp in this isolated migration-shaped fixture.
   const oldId=randomUUID(),snapshot={...later.snapshot,id:oldId},serialized=JSON.stringify(snapshot);
   const digest=createHash('sha256').update(serialized).digest('hex');
   c.sqlite.prepare(`INSERT INTO signing_issues SELECT ?, account_id,issuer,issued_at-86400001,expires_at-86400001,token_hash,?,? FROM signing_issues WHERE id=?`).run(oldId,digest,serialized,later.snapshot.id);
   expect(()=>call({...result,id:oldId,mac:sign(oldId,digest),snapshot,digest})).toThrow('CONFLICT');
  }finally{c.close();}
  expect(call(result)).toEqual({id});expect(call(result)).toEqual({id});
  expect(()=>call({...result,signature:{...signature,marketing:true}})).toThrow('CONFLICT');
  customers.updatePrivateCustomer(token,{id:customer.accountId,expectedVersion:customer.accountVersion,displayName:'TEST Neu',commandId:randomUUID()});
  const saved=call({action:'get',id}) as Saved;expect(saved.snapshot.customer).toBe('TEST Alt');expect(saved.signature).toEqual(signature);
  expect(()=>call({action:'withdraw',id,purpose:'marketing'})).toThrow('INVALID_INPUT');
 }finally{f.cleanup();}
});
