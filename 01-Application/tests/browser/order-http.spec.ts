import { reviewedShelves } from '../support/intake-shelves';
import {expect,test,type APIResponse,type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import type {CustomerMutationResult,CustomerAccount} from '../../src/customer-workspace/customer-contract';
import type {OrderMutationResult,OrderDetail,OrderReview,AssetSummary,AssetVisit,OrderPage} from '../../src/order-workspace/order-contract';
import {accessOrigin,sessionState,signIn,accessCommand,accessFixture} from '../support/access-browser';
import type {AccessEmployee} from '../../src/staff-access/access-contract';
async function post(page:Page,scope:string,operation:string,input:Record<string,unknown>={}){
 const state=await sessionState(page.request);
 return page.request.post(`${accessOrigin}/api/${scope}/${operation}`,{headers:{Origin:accessOrigin,'X-CSRF-Token':state.session?.csrfToken??state.loginCsrfToken},data:input});
}
const command=(page:Page,operation:string,input:Record<string,unknown>={})=>post(page,'order-workspace',operation,input);
async function data<T>(response:APIResponse,status=200):Promise<T>{expect(response.status(),await response.text()).toBe(status);const body=await response.json();expect(body.ok).toBe(true);return body.data as T;}
async function customer(page:Page,kind:'B2C'|'B2B'='B2C') {return data<CustomerMutationResult>(await post(page,'customer-workspace',kind==='B2C'?'create-private':'create-organization',{commandId:randomUUID(),displayName:`TEST Order ${randomUUID()}`}),201);}
async function draft(page:Page,c:CustomerMutationResult){return data<OrderMutationResult>(await command(page,'create-draft',{commandId:randomUUID(),accountId:c.accountId,kind:c.kind}),201);}
const get=(page:Page,id:string)=>command(page,'get-order',{id}).then(response=>data<OrderDetail>(response));
async function add(page:Page,order:OrderMutationResult|OrderDetail,fields:Record<string,unknown>={}){return data<OrderMutationResult>(await command(page,'add-item',{commandId:randomUUID(),id:'orderId'in order?order.orderId:order.id,expectedVersion:order.version,mode:'new',unit:'pair',quantity:1,category:'Shoes',description:'TEST same model',conditionNote:'TEST intake inspection',...fields}));}
async function registerInput(page:Page,id:string){const review=await data<OrderReview>(await command(page,'review-order',{id}));return{commandId:randomUUID(),id,expectedVersion:review.versions.order,expectedCustomerVersion:review.versions.customer,reviewDigest:review.reviewDigest,intakeShelves:reviewedShelves(review)};}

test('orders and asset HTTP require concrete role permission, valid methods and fresh scoped authorization',async({page})=>{
 expect((await command(page,'search-orders')).status()).toBe(401);
 expect((await page.request.get(`${accessOrigin}/api/order-workspace/search-orders`)).status()).toBe(405);
 for(const role of ['admin','processing']){
  await signIn(page,role,{navigate:false});
  for(const [operation,input] of [['search-orders',{}],['get-order',{id:randomUUID()}],['search-assets',{accountId:randomUUID(),kind:'B2C'}],['get-asset',{accountId:randomUUID(),kind:'B2C',id:randomUUID()}],['create-draft',{commandId:randomUUID(),accountId:randomUUID(),kind:'B2C'}]] as const){const result=await command(page,operation,input);expect(result.status()).toBe(403);expect(await result.json()).toEqual({ok:false,error:'FORBIDDEN'});}
 }
});

test('order transport preserves host/origin/CSRF limits and rejects forged immutable fields and lifecycle commands',async({page})=>{
 await signIn(page,'owner',{navigate:false});const state=await sessionState(page.request),url=`${accessOrigin}/api/order-workspace/search-orders`;
 for(const headers of [{},{Origin:'null'},{Origin:'https://evil.example'},{Origin:accessOrigin,'X-CSRF-Token':'forged'},{Origin:accessOrigin,'X-CSRF-Token':state.session!.csrfToken,Host:'localhost:4318'}] as Record<string,string>[]){expect((await page.request.post(url,{headers,data:{}})).status()).toBe(403);}
 expect((await page.request.post(url,{headers:{Origin:accessOrigin,'X-CSRF-Token':state.session!.csrfToken,'Content-Type':'application/json'},data:JSON.stringify({query:'x'.repeat(17000)})})).status()).toBe(413);
 for(const input of [{limit:51},{offset:10001},{actorId:randomUUID()},{lifecycle:['Draft']},{query:"x",accountId:'demo-customer-001'}])expect((await command(page,'search-orders',input)).status()).toBe(400);
 const c=await customer(page);
 for(const field of ['number','state','customerSnapshot','roles','actorId','createdAt'])expect((await command(page,'create-draft',{commandId:randomUUID(),accountId:c.accountId,kind:c.kind,[field]:'forged'})).status()).toBe(400);
 for(const operation of ['delete','handover','release-asset','cancel','accept','merge','process'])expect((await command(page,operation)).status()).toBe(404);
});

test('B2C saved two-pair draft has no numbers; one registration returns stable RS/two distinct AS and immutable snapshots',async({page})=>{
 await signIn(page,'reception',{navigate:false});const c=await customer(page),d=await draft(page,c);expect(d.number).toBeNull();
 const r=await add(page,d,{dueDate:'2026-12-31',conditionNote:'TEST initial dirt'});await add(page,r,{dueDate:null,conditionNote:'TEST different visit note'});
 const saved=await get(page,d.orderId);expect(saved.number).toBeNull();expect(saved.items).toHaveLength(2);expect(saved.items.every(item=>item.assetId===null&&item.assetNumber===null)).toBe(true);expect(saved.due.kind).toBe('partial');expect(saved.totals.pair).toBe(2);
 const input=await registerInput(page,d.orderId),receipt=await data<OrderMutationResult>(await command(page,'register-order',input));expect(receipt.number).toMatch(/^RS-\d{4}-C-\d{4,}$/);expect(receipt.lifecycle).toBe('Registered');
 const replay=await data<OrderMutationResult>(await command(page,'register-order',input));expect(replay).toEqual({...receipt,replayed:true});
 expect((await command(page,'register-order',{...input,reviewDigest:'0'.repeat(64)})).status()).toBe(409);
 const registered=await get(page,d.orderId);expect(new Set(registered.items.map(item=>item.assetNumber)).size).toBe(2);expect(registered.items.every(item=>/^AS-\d{6,}$/.test(item.assetNumber!))).toBe(true);expect(registered.customerSnapshot?.number).toBe(c.number);expect(registered.items[0]?.dueDate).toBe('2026-12-31');
 for(const item of registered.items){const ref={id:item.assetId,accountId:c.accountId,kind:c.kind};const asset=await data<AssetSummary>(await command(page,'get-asset',ref));expect(asset.activeVisit).toBe(true);const history=await data<OrderPage<AssetVisit>>(await command(page,'asset-history',ref));expect(history.items[0]?.orderNumber).toBe(receipt.number);}
 const live=await data<CustomerAccount>(await post(page,'customer-workspace','get',{id:c.accountId,kind:c.kind}));
 await data(await post(page,'customer-workspace','update-private',{commandId:randomUUID(),id:c.accountId,expectedVersion:live.version,displayName:`TEST Renamed ${randomUUID()}`}));
 const after=await get(page,d.orderId);expect(after.number).toBe(registered.number);expect(after.customerSnapshot).toEqual(registered.customerSnapshot);expect(after.items).toEqual(registered.items);
 expect((await command(page,'update-draft',{commandId:randomUUID(),id:d.orderId,expectedVersion:after.version,notes:'TEST blocked'})).status()).toBe(409);
 const response=await command(page,'get-order',{id:d.orderId});expect(response.headers()['cache-control']).toContain('private, no-store');expect(response.headers().vary).toContain('Cookie');
});

test('same draft with different registration command IDs commits once and returns already-registered result',async({page})=>{
 await signIn(page,'management',{navigate:false});const c=await customer(page),d=await draft(page,c);await add(page,d);
 const input=await registerInput(page,d.orderId),results=await Promise.all([command(page,'register-order',input),command(page,'register-order',{...input,commandId:randomUUID()})]);
 const receipts=await Promise.all(results.map(result=>data<OrderMutationResult>(result)));expect(new Set(receipts.map(r=>r.number)).size).toBe(1);expect(receipts.filter(r=>r.alreadyRegistered)).toHaveLength(1);expect((await get(page,d.orderId)).items).toHaveLength(1);
});

test('B2B groups remain anonymous, pairs/pieces separate, customer re-used and impossible calendar dates rejected',async({page})=>{
 await signIn(page,'owner',{navigate:false});const c=await customer(page,'B2B'),d=await draft(page,c);
 for(const dueDate of ['2026-02-29','2026-04-31','2026-13-01','01.12.2026'])expect((await command(page,'add-item',{commandId:randomUUID(),id:d.orderId,expectedVersion:d.version,mode:'group',unit:'pair',quantity:30,category:'Shoes',description:'TEST group',dueDate})).status()).toBe(400);
 const r=await add(page,d,{mode:'group',quantity:30,dueDate:'2026-12-01'});await add(page,r,{mode:'group',unit:'piece',quantity:2,dueDate:'2026-12-03'});
 const registered=await data<OrderMutationResult>(await command(page,'register-order',await registerInput(page,d.orderId)));expect(registered.number).toMatch(/^RS-\d{4}-B-\d{4,}$/);
 const stored=await get(page,d.orderId);expect(stored.totals.pair).toBe(30);expect(stored.totals.piece).toBe(2);expect(stored.items.every(item=>item.assetId===null&&item.assetNumber===null)).toBe(true);expect(stored.due.kind).toBe('range');
 const later=await draft(page,c);await add(page,later,{mode:'group',quantity:20});await data(await command(page,'register-order',await registerInput(page,later.orderId)));expect((await get(page,later.orderId)).customer.number).toBe(c.number);
});

test('review is version bound: changed customer, archived customer, foreign unit/contact and empty order cannot register',async({page})=>{
 await signIn(page,'management',{navigate:false});const c=await customer(page,'B2B'),other=await customer(page,'B2B');
 const child=await data<CustomerMutationResult>(await post(page,'customer-workspace','create-unit',{commandId:randomUUID(),organizationId:other.accountId,expectedAccountVersion:1,name:'TEST foreign'}),201);
 expect((await command(page,'create-draft',{commandId:randomUUID(),accountId:c.accountId,kind:'B2B',unitId:child.entityId})).status()).toBe(400);
 const d=await draft(page,c);expect((await command(page,'register-order',{commandId:randomUUID(),id:d.orderId,expectedVersion:d.version,expectedCustomerVersion:1,reviewDigest:'0'.repeat(64)})).status()).toBe(409);await add(page,d);
 const input=await registerInput(page,d.orderId),live=await data<CustomerAccount>(await post(page,'customer-workspace','get',{id:c.accountId,kind:c.kind}));
 const changed=await data<CustomerMutationResult>(await post(page,'customer-workspace','update-organization',{commandId:randomUUID(),id:c.accountId,expectedVersion:live.version,displayName:`TEST changed ${randomUUID()}`}));
 expect((await command(page,'register-order',input)).status()).toBe(409);
 const fresh=await registerInput(page,d.orderId);await data(await post(page,'customer-workspace','archive-account',{commandId:randomUUID(),id:c.accountId,kind:c.kind,expectedVersion:changed.version,archived:true}));expect((await command(page,'register-order',fresh)).status()).toBe(409);
 expect((await command(page,'get-order',{id:d.orderId})).status()).toBe(200);
});

test('AS scope, explicit physical identity, duplicate reference and active visit prevent invalid registration',async({page})=>{
 await signIn(page,'owner',{navigate:false});const c=await customer(page),other=await customer(page),d=await draft(page,c);await add(page,d);await data(await command(page,'register-order',await registerInput(page,d.orderId)));const original=(await get(page,d.orderId)).items[0]!;
 const foreign=await draft(page,other),foreignAsset=await command(page,'add-item',{commandId:randomUUID(),id:foreign.orderId,expectedVersion:foreign.version,mode:'existing',assetId:original.assetId,identityConfirmed:true,unit:'pair',quantity:1,category:'Shoes',description:'TEST foreign'});expect(foreignAsset.status()).toBe(404);expect(await foreignAsset.json()).toEqual({ok:false,error:'NOT_FOUND'});
 const absentAsset=await command(page,'add-item',{commandId:randomUUID(),id:foreign.orderId,expectedVersion:foreign.version,mode:'existing',assetId:randomUUID(),identityConfirmed:true,unit:'pair',quantity:1,category:'Shoes',description:'TEST absent'});expect(absentAsset.status()).toBe(404);expect(await absentAsset.json()).toEqual({ok:false,error:'NOT_FOUND'});
 const again=await draft(page,c);expect((await command(page,'add-item',{commandId:randomUUID(),id:again.orderId,expectedVersion:again.version,mode:'existing',assetId:original.assetId,identityConfirmed:false,unit:'pair',quantity:1,category:'Shoes',description:'TEST physical'})).status()).toBe(400);
 const ref=await add(page,again,{mode:'existing',assetId:original.assetId,identityConfirmed:true});
 expect((await command(page,'add-item',{commandId:randomUUID(),id:again.orderId,expectedVersion:ref.version,mode:'existing',assetId:original.assetId,identityConfirmed:true,unit:'pair',quantity:1,category:'Shoes',description:'TEST duplicate'})).status()).toBe(409);
 const blockedReview=await command(page,'review-order',{id:again.orderId});expect(blockedReview.status()).toBe(409);expect(await blockedReview.json()).toEqual({ok:false,error:'ASSET_ACTIVE'});
 const blockedRegistration=await command(page,'register-order',{commandId:randomUUID(),id:again.orderId,expectedVersion:ref.version,expectedCustomerVersion:1,reviewDigest:'0'.repeat(64)});expect(blockedRegistration.status()).toBe(409);expect(await blockedRegistration.json()).toEqual({ok:false,error:'ASSET_ACTIVE'});
 for(const operation of ['get-asset','asset-history'])expect((await command(page,operation,{accountId:other.accountId,kind:other.kind,id:original.assetId})).status()).toBe(404);
 const found=await data<OrderPage<AssetSummary>>(await command(page,'search-assets',{accountId:c.accountId,kind:c.kind,query:original.assetNumber}));expect(found.items.map(item=>item.id)).toContain(original.assetId);
});

test('revoked role blocks previously successful order command replay and later asset/search reads',async({page,browser})=>{
 await signIn(page,'reception',{navigate:false});const c=await customer(page),input={commandId:randomUUID(),accountId:c.accountId,kind:c.kind};const d=await data<OrderMutationResult>(await command(page,'create-draft',input),201);
 const context=await browser.newContext(),admin=await context.newPage();
 try{await signIn(admin,'owner',{navigate:false});const listing=await data<{employees:AccessEmployee[]}>(await admin.request.get(accessOrigin+'/api/staff-access/employees'));const employee=listing.employees.find(e=>e.id===accessFixture('reception').id)!;
 await data(await accessCommand(admin,'update-employee',{id:employee.id,displayName:employee.displayName,locale:employee.locale,active:employee.active,roles:['ProcessingEmployee'],expectedVersion:employee.version,commandId:randomUUID()}));
 for(const [operation,body] of [['create-draft',input],['get-order',{id:d.orderId}],['search-assets',{accountId:c.accountId,kind:c.kind}]] as const)expect([401,403]).toContain((await command(page,operation,body)).status());
 }finally{await context.close();}
});
