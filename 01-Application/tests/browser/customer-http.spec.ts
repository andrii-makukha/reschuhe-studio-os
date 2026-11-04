import { expect, test, type Page, type APIResponse } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { CustomerAccount, CustomerMutationResult, CustomerPage, CustomerSummary, OrganizationContact, OrganizationalUnit, OrganizationPage } from '../../src/customer-workspace/customer-contract';
import type { AccessEmployee } from '../../src/staff-access/access-contract';
import { accessCommand, accessFixture, accessOrigin, sessionState, signIn } from '../support/access-browser';

const endpoint=(operation:string)=>`${accessOrigin}/api/customer-workspace/${operation}`;
async function command(page:Page,operation:string,input:Record<string,unknown>={}){
  const state=await sessionState(page.request);
  return page.request.post(endpoint(operation),{headers:{Origin:accessOrigin,'X-CSRF-Token':state.session?.csrfToken??state.loginCsrfToken},data:input});
}
async function data<T>(response:APIResponse,status=200):Promise<T>{expect(response.status()).toBe(status);const result=await response.json();expect(result.ok).toBe(true);return result.data as T;}
async function create(page:Page,kind:'B2C'|'B2B',displayName:string,extra:Record<string,unknown>={}){
  return data<CustomerMutationResult>(await command(page,kind==='B2C'?'create-private':'create-organization',{commandId:randomUUID(),displayName,...extra}),201);
}
async function account(page:Page,receipt:Pick<CustomerMutationResult,'kind'|'accountId'>){return data<CustomerAccount>(await command(page,'get',{kind:receipt.kind,id:receipt.accountId}));}

// All fixtures are synthetic, physically separate from the owner's development dataset.
test('customer HTTP closes anonymous, wrong-method and unauthorized searches without counts or identity details',async({page})=>{
  const anonymous=await command(page,'search',{kind:'B2C',query:'TEST private'});
  expect(anonymous.status()).toBe(401);expect(await anonymous.json()).toEqual({ok:false,error:'UNAUTHENTICATED'});
  const get=await page.request.get(endpoint('search')+'?query=TEST');expect(get.status()).toBe(405);expect(get.headers().allow).toBe('POST');
  for(const role of ['admin','processing']){
    await signIn(page,role,{navigate:false});
    for(const operation of ['search','duplicates']){
      const response=await command(page,operation,operation==='search'?{kind:'B2C',query:'TEST'}:{kind:'B2C',displayName:'TEST'});
      expect(response.status()).toBe(403);expect(await response.json()).toEqual({ok:false,error:'FORBIDDEN'});
    }
    expect((await command(page,'create-private',{commandId:randomUUID(),displayName:'TEST denied'})).status()).toBe(403);
  }
});

test('customer transport rejects hostile origin, CSRF, oversized input and forged immutable authority',async({page})=>{
  await signIn(page,'owner',{navigate:false});const state=await sessionState(page.request);
  const invalidHeaders: Record<string,string>[] = [{},{Origin:'null'},{Origin:'https://evil.example'},{Origin:accessOrigin,'X-CSRF-Token':'forged'}];
  for(const headers of invalidHeaders){
    const response=await page.request.post(endpoint('search'),{headers,data:{kind:'B2C'}});expect(response.status()).toBe(403);
  }
  for(const input of [{kind:'B2C',status:['active']},{kind:'B2C',sort:'DROP TABLE customer_accounts'},{kind:'B2C',limit:51},{kind:'B2C',offset:10001},{kind:'B2C',actorId:accessFixture().id}])expect((await command(page,'search',input)).status()).toBe(400);
  for(const field of ['number','kind','roles','actorId','status'])expect((await command(page,'create-private',{commandId:randomUUID(),displayName:'TEST forged',[field]:'forged'})).status()).toBe(400);
  const large=await page.request.post(endpoint('search'),{headers:{Origin:accessOrigin,'X-CSRF-Token':state.session!.csrfToken,'Content-Type':'application/json'},data:JSON.stringify({query:'x'.repeat(17000),kind:'B2C'})});expect(large.status()).toBe(413);
  for(const operation of ['delete','merge','export','bootstrap'])expect((await command(page,operation,{})).status()).toBe(404);
});

test('B2C creates only on commit, replays one immutable command, preserves display data and applies partial edits',async({page})=>{
  await signIn(page,'reception',{navigate:false});
  const input={commandId:randomUUID(),displayName:'TEST Müller Ёлка '+randomUUID().slice(0,6),firstName:'TEST Анна',phone:' +49 (030) 123-456 ',email:' TEST.Unicode@Example.test ',address:{city:'TEST Berlin',postalCode:'00123',countryCode:'de'}};
  const receipt=await data<CustomerMutationResult>(await command(page,'create-private',input),201);expect(receipt.number).toMatch(/^K-\d{6,}$/);expect(receipt.replayed).toBe(false);
  const replay=await data<CustomerMutationResult>(await command(page,'create-private',input),201);expect(replay).toEqual({...receipt,replayed:true});
  expect((await command(page,'create-private',{...input,displayName:'TEST collision'})).status()).toBe(409);
  const stored=await account(page,receipt);expect(stored.displayName).toBe(input.displayName);expect(stored.phone).toBe(input.phone);expect(stored.email).toBe(input.email);expect(stored.address?.postalCode).toBe('00123');expect(stored.address?.countryCode).toBe('DE');
  const patch={commandId:randomUUID(),id:stored.id,expectedVersion:stored.version,address:{city:'TEST Москва'}};
  const edited=await data<CustomerMutationResult>(await command(page,'update-private',patch));
  const after=await account(page,receipt);expect(after.phone).toBe(input.phone);expect(after.address?.postalCode).toBe('00123');expect(after.address?.city).toBe('TEST Москва');expect(after.number).toBe(receipt.number);
  await data(await command(page,'update-private',{commandId:randomUUID(),id:stored.id,expectedVersion:edited.version,phone:null}));
  expect((await account(page,receipt)).phone).toBeNull();
  // Replaying an earlier successful patch returns its original receipt after later changes.
  expect(await data(await command(page,'update-private',patch))).toEqual({...edited,replayed:true});
  expect((await command(page,'update-private',{commandId:randomUUID(),id:stored.id,expectedVersion:1,displayName:'TEST stale'})).status()).toBe(409);
  const response=await command(page,'get',{kind:'B2C',id:stored.id});expect(response.headers()['cache-control']).toContain('private, no-store');expect(response.headers().vary).toContain('Cookie');
});

test('Unicode, phone, email and literal injection search stay server-scoped and duplicates require a deliberate decision',async({page})=>{
  await signIn(page,'management',{navigate:false});
  const suffix=randomUUID().slice(0,8),name=`TEST Müller Straße Ёлка ${suffix}`,phone='+49 (030) 777-'+suffix.replace(/\D/g,'')+'111',email=`TEST.${suffix}@Example.test`;
  const receipt=await create(page,'B2C',name,{phone,email});
  for(const query of [`muller strasse елка ${suffix}`,'49030777',email.toLowerCase(),receipt.number]){
    const rows=await data<CustomerPage<CustomerSummary>>(await command(page,'search',{kind:'B2C',query}));expect(rows.items.some(item=>item.id===receipt.accountId)).toBe(true);
  }
  const duplicate=await command(page,'create-private',{commandId:randomUUID(),displayName:name});expect(duplicate.status()).toBe(409);expect(await duplicate.json()).toEqual({ok:false,error:'DUPLICATE_REVIEW_REQUIRED'});
  const review=await data<{items:unknown[]}>(await command(page,'duplicates',{kind:'B2C',displayName:name}));expect(review.items.length).toBeGreaterThan(0);
  const separate=await create(page,'B2C',name,{allowPossibleDuplicate:true});expect(separate.accountId).not.toBe(receipt.accountId);expect(separate.number).not.toBe(receipt.number);
  for(const query of ["' OR 1=1 --",'%_\\'])expect((await data<CustomerPage<CustomerSummary>>(await command(page,'search',{kind:'B2C',query}))).items).toEqual([]);
  const literal=`TEST <script>alert('TEST')</script> ${randomUUID()}`;const script=await create(page,'B2C',literal);expect((await account(page,script)).displayName).toBe(literal);
  expect((await command(page,'get',{kind:'B2B',id:receipt.accountId})).status()).toBe(404);
  expect((await command(page,'get',{kind:'B2C',id:randomUUID()})).status()).toBe(404);
  expect((await command(page,'get',{kind:'B2C',id:'demo-customer-001'})).status()).toBe(400);
});

test('organization children enforce ownership, explicit primary, hierarchy and aggregate versions through actual HTTP',async({page})=>{
  await signIn(page,'management',{navigate:false});
  const org=await create(page,'B2B',`TEST Organisation ${randomUUID()}`),other=await create(page,'B2B',`TEST Other ${randomUUID()}`);expect(org.number).toMatch(/^ORG-\d{6,}$/);
  const unit=await data<CustomerMutationResult>(await command(page,'create-unit',{commandId:randomUUID(),organizationId:org.accountId,expectedAccountVersion:1,name:'TEST Abteilung'}),201);
  const contact=await data<CustomerMutationResult>(await command(page,'create-contact',{commandId:randomUUID(),organizationId:org.accountId,expectedAccountVersion:unit.accountVersion,displayName:'TEST Ansprechpartner',unitId:unit.entityId,isPrimary:true}),201);
  const current=await account(page,org);expect(current.kind==='B2B'&&current.primaryContactId).toBe(contact.entityId);
  for(const operation of ['contact','unit'])expect((await command(page,operation,{organizationId:other.accountId,id:operation==='contact'?contact.entityId:unit.entityId})).status()).toBe(404);
  expect((await command(page,'create-contact',{commandId:randomUUID(),organizationId:other.accountId,expectedAccountVersion:1,displayName:'TEST cross',unitId:unit.entityId,isPrimary:false})).status()).toBe(400);
  expect((await command(page,'update-unit',{commandId:randomUUID(),organizationId:org.accountId,id:unit.entityId,expectedAccountVersion:current.version,expectedVersion:1,parentId:unit.entityId})).status()).toBe(400);
  const race=await Promise.all(['A','B'].map(label=>command(page,'create-unit',{commandId:randomUUID(),organizationId:org.accountId,expectedAccountVersion:current.version,name:`TEST child ${label}`})));expect(race.map(result=>result.status()).sort()).toEqual([201,409]);
  const now=await account(page,org);const removed=await data<CustomerMutationResult>(await command(page,'archive-contact',{commandId:randomUUID(),organizationId:org.accountId,id:contact.entityId,expectedAccountVersion:now.version,expectedVersion:1,archived:true}));
  const after=await account(page,org);expect(after.kind==='B2B'&&after.primaryContactId).toBeNull();
  const contacts=await data<OrganizationPage<OrganizationContact>>(await command(page,'contacts',{organizationId:org.accountId,status:'all'}));expect(contacts.items.find(item=>item.id===contact.entityId)?.status).toBe('archived');expect(contacts.accountVersion).toBe(removed.accountVersion);
  const history=await command(page,'history',{kind:'B2B',accountId:org.accountId});expect(history.status()).toBe(200);const historyText=await history.text();expect(historyText).not.toContain('TEST Ansprechpartner');expect(historyText).not.toContain('payload_digest');expect(historyText).toContain('changedFields');
});

test('archive and restore keep stable identities and separately archived children, while reception cannot archive',async({page})=>{
  await signIn(page,'management',{navigate:false});const org=await create(page,'B2B',`TEST Archive ${randomUUID()}`);
  const unit=await data<CustomerMutationResult>(await command(page,'create-unit',{commandId:randomUUID(),organizationId:org.accountId,expectedAccountVersion:1,name:'TEST archived unit'}),201);
  const removed=await data<CustomerMutationResult>(await command(page,'archive-unit',{commandId:randomUUID(),organizationId:org.accountId,id:unit.entityId,expectedAccountVersion:unit.accountVersion,expectedVersion:1,archived:true}));
  const archived=await data<CustomerMutationResult>(await command(page,'archive-account',{commandId:randomUUID(),kind:'B2B',id:org.accountId,expectedVersion:removed.accountVersion,archived:true}));
  expect((await account(page,org)).status).toBe('archived');
  expect((await command(page,'update-organization',{commandId:randomUUID(),id:org.accountId,expectedVersion:archived.version,displayName:'TEST blocked'})).status()).toBe(409);
  await data(await command(page,'archive-account',{commandId:randomUUID(),kind:'B2B',id:org.accountId,expectedVersion:archived.version,archived:false}));
  const restored=await account(page,org);expect(restored.id).toBe(org.accountId);expect(restored.number).toBe(org.number);expect(restored.status).toBe('active');
  const units=await data<OrganizationPage<OrganizationalUnit>>(await command(page,'units',{organizationId:org.accountId,status:'all'}));expect(units.items[0]?.status).toBe('archived');expect(units.items[0]?.effectiveActive).toBe(false);
  await signIn(page,'reception',{navigate:false});expect((await command(page,'get',{kind:'B2B',id:org.accountId})).status()).toBe(200);
  for(const operation of ['archive-account','archive-unit','archive-contact']){
    const body=operation==='archive-account'?{commandId:randomUUID(),kind:'B2B',id:org.accountId,expectedVersion:restored.version,archived:true}:{commandId:randomUUID(),organizationId:org.accountId,id:unit.entityId,expectedVersion:1,expectedAccountVersion:restored.version,archived:false};
    expect((await command(page,operation,body)).status()).toBe(403);
  }
});

test('parallel create requests allocate unique numbers and each identical command commits once',async({page})=>{
  await signIn(page,'owner',{navigate:false});
  const batch=Array.from({length:6},()=>({commandId:randomUUID(),displayName:`TEST concurrent ${randomUUID()}`}));
  const responses=await Promise.all(batch.flatMap(input=>[command(page,'create-private',input),command(page,'create-private',input)]));
  const receipts=await Promise.all(responses.map(response=>data<CustomerMutationResult>(response,201)));
  expect(new Set(receipts.map(item=>item.accountId)).size).toBe(6);expect(new Set(receipts.map(item=>item.number)).size).toBe(6);expect(receipts.filter(item=>!item.replayed)).toHaveLength(6);
});

test('revoking a role blocks old reads, writes and command replay without an account-existence oracle',async({page,browser})=>{
  await signIn(page,'reception',{navigate:false});const input={commandId:randomUUID(),displayName:`TEST revoked ${randomUUID()}`};
  const created=await data<CustomerMutationResult>(await command(page,'create-private',input),201);
  const context=await browser.newContext(),administrator=await context.newPage();
  try{
    await signIn(administrator,'owner',{navigate:false});
    const listing=await data<{employees:AccessEmployee[]}>(await administrator.request.get(accessOrigin+'/api/staff-access/employees'));
    const employee=listing.employees.find(item=>item.id===accessFixture('reception').id)!;
    const changed=await accessCommand(administrator,'update-employee',{id:employee.id,displayName:employee.displayName,locale:employee.locale,active:employee.active,roles:['ProcessingEmployee'],expectedVersion:employee.version,commandId:randomUUID()});expect(changed.status()).toBe(200);
    for(const [operation,body] of [['get',{kind:'B2C',id:created.accountId}],['search',{kind:'B2C'}],['create-private',input]] as const){
      const response=await command(page,operation,body);expect([401,403]).toContain(response.status());expect(Object.keys(await response.json()).sort()).toEqual(['error','ok']);
    }
    const newListing=await data<{employees:AccessEmployee[]}>(await administrator.request.get(accessOrigin+'/api/staff-access/employees'));
    const current=newListing.employees.find(item=>item.id===employee.id)!;
    expect((await accessCommand(administrator,'update-employee',{id:employee.id,displayName:current.displayName,locale:current.locale,active:current.active,roles:['Reception'],expectedVersion:current.version,commandId:randomUUID()})).status()).toBe(200);
  }finally{await context.close();}
});
