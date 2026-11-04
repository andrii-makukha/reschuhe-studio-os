import { describe, expect, it } from 'vitest';
import { parseCustomerRequest } from '../../src/server/customer-workspace-http/customer-request';
import { readAccessBody } from '../../src/server/staff-access-http/request-guards';
const id='11111111-1111-4111-8111-111111111111';
const other='22222222-2222-4222-8222-222222222222';
const commandId='33333333-3333-4333-8333-333333333333';
describe('customer workspace request transport',()=>{
  it('keeps PII in bounded POST bodies and enforces a known kind/sort/status',()=>{
    expect(parseCustomerRequest('search',{kind:'B2C',query:'TEST Müller',status:'all',sort:'name-asc',limit:20,offset:0})).toEqual({operation:'search',input:{kind:'B2C',query:'TEST Müller',status:'all',sort:'name-asc',limit:20,offset:0}});
    for(const body of [{kind:'unknown'},{kind:'B2C',sort:'DROP TABLE customer_accounts'},{kind:'B2C',offset:-1},{kind:'B2C',limit:1.5},{kind:'B2C',status:['active']},{kind:'B2C',sort:['name-asc']}])expect(()=>parseCustomerRequest('search',body)).toThrow();
  });
  it('rejects authority, business numbering, kinds and immutable attributes supplied by the client',()=>{
    for(const field of ['actorId','roles','number','status','id','kind'])expect(()=>parseCustomerRequest('create-private',{commandId,displayName:'TEST Customer',[field]:'forged'})).toThrow();
    expect(()=>parseCustomerRequest('archive-account',{commandId,id,kind:'B2C',expectedVersion:1,archived:false,force:true})).toThrow();
  });
  it('preserves omitted patch fields while explicit nulls remain deliberate clearing operations',()=>{
    const result=parseCustomerRequest('update-private',{commandId,id,expectedVersion:1,displayName:'TEST renamed'});
    expect(result).toEqual({operation:'update-private',input:{commandId,id,expectedVersion:1,displayName:'TEST renamed'}});
    expect(parseCustomerRequest('update-private',{commandId,id,expectedVersion:1,phone:null,address:{city:null}})).toEqual({operation:'update-private',input:{commandId,id,expectedVersion:1,phone:null,address:{city:null}}});
  });
  it('validates nested address keys and values without silently stripping unknown data',()=>{
    expect(()=>parseCustomerRequest('create-private',{commandId,displayName:'TEST',address:{city:'TEST',passport:'forged'}})).toThrow();
    expect(()=>parseCustomerRequest('create-private',{commandId,displayName:'TEST',address:[]})).toThrow();
    expect(()=>parseCustomerRequest('create-private',{commandId,displayName:'TEST',address:{city:15}})).toThrow();
  });
  it('requires scoped child identities and both version guards for edit/archive',()=>{
    expect(parseCustomerRequest('update-contact',{commandId,organizationId:other,id,expectedAccountVersion:2,expectedVersion:1,phone:null})).toEqual({operation:'update-contact',input:{commandId,organizationId:other,id,expectedAccountVersion:2,expectedVersion:1,phone:null}});
    expect(()=>parseCustomerRequest('archive-unit',{commandId,organizationId:other,id,expectedVersion:1,archived:true})).toThrow();
    expect(()=>parseCustomerRequest('get',{kind:'B2C',id:'demo-customer-001'})).toThrow();
  });
  it('allows a full contact edit within the customer transport budget without weakening the staff default',async()=>{
    const body={commandId,organizationId:other,expectedAccountVersion:1,id,expectedVersion:1,displayName:'TEST',firstName:null,lastName:null,roleLabel:null,phone:null,email:null,unitId:null,isPrimary:false};
    const request=()=>new Request('http://127.0.0.1:4318/api/customer-workspace/update-contact',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    await expect(readAccessBody(request())).rejects.toBeDefined();
    expect(parseCustomerRequest('update-contact',await readAccessBody(request(),{maxKeys:16})).operation).toBe('update-contact');
  });
  it('has no transport operation for hard delete, merge, data export or an arbitrary server method',()=>{
    for(const operation of ['delete','merge','export','bootstrap','__proto__'])expect(()=>parseCustomerRequest(operation,{})).toThrow();
  });
});
