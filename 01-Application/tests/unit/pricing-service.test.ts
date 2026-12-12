import { reviewedShelves } from '../support/intake-shelves';
import { ensureTestShelf } from '../support/intake-shelf-fixture';
import { randomBytes,randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest';
import { readDaySummary } from '../../src/server/day-summary/read-summary';
import { processingAction } from '../../src/server/processing/responsibility';
import { shiftAction } from '../../src/server/shifts/service';
import { createOrderPricing } from '../../src/server/service-pricing/pricing-service';
import { createOrderWorkspace } from '../../src/server/order-workspace/order-service';
import { createCustomerWorkspace } from '../../src/server/customer-workspace/customer-service';
import { createStaffAccess } from '../../src/server/staff-access/staff-access-service';
import { createAccessTestRoot } from '../support/access-test-root';
import * as database from '../../src/server/database/access-database';
import type { AccessRole } from '../../src/staff-access/access-contract';
import { PRICING_REPLAY_MS,type AcceptPricingInput,type ServiceFields } from '../../src/service-pricing/pricing-contract';
let fixture:ReturnType<typeof createAccessTestRoot>,time:number,token:string,password:string,pricing:ReturnType<typeof createOrderPricing>,orders:ReturnType<typeof createOrderWorkspace>,customers:ReturnType<typeof createCustomerWorkspace>,auth:ReturnType<typeof createStaffAccess>;
const runtimeInstanceId='pricing-native',id=()=>randomUUID(),secret=()=>randomBytes(24).toString('base64url');
function db<T>(action:(sqlite:ReturnType<typeof database.openAccessDatabase>['sqlite'])=>T):T{const connection=database.openAccessDatabase(fixture.settings);try{return action(connection.sqlite);}finally{connection.close();}}
function startShift(t=token){shiftAction(fixture.settings,runtimeInstanceId,t,{action:'start',expectedVersion:0,commandId:id()},time);}
function count(table:string){if(!['commercial_drafts','commercial_lines','commercial_acceptances','pricing_commands','pricing_events','orders','assets','active_asset_visits'].includes(table))throw Error('Unexpected test table');return db(sqlite=>(sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as {n:number}).n);}
const fields:ServiceFields={nameDe:'TEST Reinigung mit Trocknung',nameRu:'TEST Очистка с сушкой',descriptionDe:'TEST included drying is not charged again',descriptionRu:'TEST включенные действия без дополнительной строки',direction:'cleaning',units:['pair','piece'],categories:[],status:'active'};
function service(extra:Partial<ServiceFields>={}){const receipt=pricing.createService(token,{...fields,...extra,code:`TEST_${id().slice(0,8)}`,commandId:id()});return pricing.getService(token,{serviceId:receipt.entityId});}
function tax(rate='19',code=`TEST_TAX_${id().slice(0,8)}`){const receipt=pricing.saveTaxConfiguration(token,{code,expectedVersion:0,label:'TEST synthetic VAT',mode:'vat',rate,reason:'TEST fixture only, no business tax applicability',active:true,commandId:id()});return pricing.listTaxConfigurations(token).items.find(row=>row.id===receipt.entityId)!;}
function price(serviceId:string,kind:'B2C'|'B2B'='B2C',unit:'pair'|'piece'='pair',amount='19,99',basis:'NET'|'GROSS'='GROSS',taxId=tax().id){return pricing.publishPrice(token,{serviceId,kind,unit,amount,basis,taxConfigurationId:taxId,sourceNote:'TEST synthetic offer only',active:true,expectedVersion:0,commandId:id()});}
function customer(kind:'B2C'|'B2B'='B2C'){const receipt=kind==='B2C'?customers.createPrivateCustomer(token,{displayName:`TEST private ${id()}`,commandId:id()}):customers.createOrganization(token,{displayName:`TEST organization ${id()}`,commandId:id()});return customers.getCustomer(token,{kind,id:receipt.accountId});}
function registered(options:{kind?:'B2C'|'B2B';quantities?:number[];unit?:'pair'|'piece';account?:ReturnType<typeof customer>}={}){const account=options.account??customer(options.kind??'B2C'),draft=orders.createDraft(token,{accountId:account.id,kind:account.kind,commandId:id()});let current=orders.getOrder(token,{id:draft.orderId});for(const quantity of options.quantities??[1]){orders.addItem(token,{id:current.id,expectedVersion:current.version,mode:quantity===1?'new':'group',unit:options.unit??'pair',quantity,category:'footwear',description:`TEST intake quantity${quantity}`,conditionNote:'TEST intake inspection',dueDate:'2027-01-12',commandId:id()});current=orders.getOrder(token,{id:current.id});}const review=orders.reviewOrder(token,{id:current.id});const command={id:current.id,expectedVersion:review.versions.order,expectedCustomerVersion:review.versions.customer,reviewDigest:review.reviewDigest,intakeShelves:reviewedShelves(review,ensureTestShelf(fixture.settings,runtimeInstanceId,token,time)),commandId:id()};const receipt=orders.registerOrder(token,command);return{order:orders.getOrder(token,{id:current.id}),registerCommand:command,registerReceipt:receipt};}
function start(order=registered().order){const receipt=pricing.createCommercialDraft(token,{orderId:order.id,expectedOrderVersion:order.version,commandId:id()});return{order,receipt};}
function line(orderId:string,serviceId:string,priceVersionId:string|null=null,orderItemId?:string){const current=pricing.getPricing(token,{orderId});return pricing.addLine(token,{orderId,expectedVersion:current.draft!.version,orderItemId:orderItemId??current.order.items[0]!.id,serviceId,priceVersionId,commandId:id()});}
function acceptInput(orderId:string):AcceptPricingInput{const review=pricing.reviewPricing(token,{orderId});return{orderId,expectedVersion:review.draftVersion,expectedOrderVersion:review.orderVersion,reviewDigest:review.reviewDigest,agreementMethod:'in_person',agreementParty:'TEST customer representative',agreementBasis:'TEST fact recorded by employee, not a signature',agreementConfirmed:true,commandId:id()};}
function ready(options:Parameters<typeof registered>[0]={}){const registeredOrder=registered(options),s=service(),p=price(s.serviceId,registeredOrder.order.customer.kind,registeredOrder.order.items[0]!.unit);start(registeredOrder.order);for(const item of registeredOrder.order.items)line(registeredOrder.order.id,s.serviceId,p.entityId,item.id);return{...registeredOrder,service:s,price:p};}
async function employee(login:string,roles:readonly AccessRole[]){const temporary=secret(),final=secret();const account=await auth.createEmployee(token,{login,displayName:`TEST ${login}`,locale:'de',roles,password:temporary,commandId:id()});const first=await auth.login({login,password:temporary});await auth.changeOwnPassword(first.token,{currentPassword:temporary,newPassword:final,commandId:id()});return{account,session:await auth.login({login,password:final}),password:final};}
function childProcess(calls:{method:string;input:unknown}[],childToken=token){const source=`import fs from 'node:fs';import {createOrderPricing} from ${JSON.stringify(path.resolve('src/server/service-pricing/pricing-service.ts'))};const data=JSON.parse(fs.readFileSync(0,'utf8')),service=createOrderPricing(data.settings,{runtimeInstanceId:data.runtime,now:()=>data.time});const result=data.calls.map(call=>{try{return{ok:true,value:service[call.method](data.token,call.input)}}catch(error){return{ok:false,code:error.code}}});process.stdout.write(JSON.stringify(result));`;
 return new Promise<{ok:boolean;value?:ReturnType<typeof pricing.acceptPricing>;code?:string}[]>((resolve,reject)=>{const child=spawn(process.execPath,['--conditions=react-server','--import=tsx','--input-type=module','-e',source],{cwd:process.cwd(),stdio:['pipe','pipe','pipe']});let output='';child.stdout.on('data',chunk=>output+=chunk.toString());child.stderr.resume();child.on('error',reject);child.on('close',code=>code===0?resolve(JSON.parse(output)):reject(Error(`Synthetic pricing process failed (${code})`)));child.stdin.end(JSON.stringify({settings:fixture.settings,runtime:runtimeInstanceId,time,token:childToken,calls}));});}
beforeEach(async()=>{fixture=createAccessTestRoot();time=Date.parse('2026-11-05T12:00:00Z');auth=createStaffAccess(fixture.settings,{runtimeInstanceId,now:()=>time,policy:{idleMs:15*60_000}});customers=createCustomerWorkspace(fixture.settings,{runtimeInstanceId,now:()=>time});orders=createOrderWorkspace(fixture.settings,{runtimeInstanceId,now:()=>time});pricing=createOrderPricing(fixture.settings,{runtimeInstanceId,now:()=>time});password=secret();await auth.bootstrapAdministrator({login:'owner',displayName:'TEST owner',locale:'de',roles:['Admin','Management'],password});token=(await auth.login({login:'owner',password})).token;});
afterEach(()=>{vi.restoreAllMocks();fixture.cleanup();});
describe('ReSchuhe reception price list',()=>{
 function catalogue() {
  const config=tax();
  pricing.installStudioList(token,{commandId:id(),taxConfigurationId:config.id});
  const list=pricing.searchServices(token,{limit:50}).items;
  const rate=(code:string)=>list.find(s=>s.code===code)!;
  return {config,list,rate};
 }
 it('installs 19 bilingual positions once, protects publication and rolls a failed selection back',async()=>{
  const {config,list,rate}=catalogue();
  expect(list).toHaveLength(19);
  expect(list.filter(s=>s.prices.length)).toHaveLength(11);
  expect(list.every(s=>s.nameDe&&s.nameRu)).toBe(true);
  const request={commandId:id(),taxConfigurationId:config.id};
  const desk=await employee('desk',['Reception']);
  expect(()=>pricing.installStudioList(desk.session.token,request)).toThrow('FORBIDDEN');
  pricing.installStudioList(token,request);
  expect(pricing.installStudioList(token,request).replayed).toBe(true);
  const {order,receipt}=start();
  const base=rate('RS_SHOE_M'), protection=rate('RS_PROTECT');
  const choice=(s:typeof base)=>({serviceId:s.serviceId,priceVersionId:s.prices[0]!.id});
  const body={commandId:id(),orderId:order.id,expectedVersion:receipt.version,orderItemId:order.items[0]!.id,selections:[choice(base),choice(protection)]};
  expect(()=>pricing.addSelection(desk.session.token,{...body,selections:[choice(base),choice(base)]})).toThrow('DUPLICATE_SERVICE');
  expect(pricing.getPricing(token,{orderId:order.id}).draft!.lines).toHaveLength(0);
  pricing.addSelection(desk.session.token,body);
  expect(pricing.addSelection(desk.session.token,body).replayed).toBe(true);
  expect(pricing.reviewPricing(desk.session.token,{orderId:order.id}).pricing.calculation!.grossCents).toBe(2698);
 });
 it('keeps included work and add-ons distinct, calculates 4 same-category pairs and freezes their shares',()=>{
  const {rate,config}=catalogue(), medium=rate('RS_SHOE_M'), high=rate('RS_SHOE_L'), extra=rate('RS_PROTECT');
  const eligible=start(registered({quantities:[1,1,1,1]}).order).order;
  for(const item of eligible.items) line(eligible.id,medium.serviceId,medium.prices[0]!.id,item.id);
  line(eligible.id,extra.serviceId,extra.prices[0]!.id);
  const calculation=pricing.reviewPricing(token,{orderId:eligible.id}).pricing.calculation!;
  expect(calculation.grossCents).toBe(7698);
  expect(calculation.lines.filter(l=>l.familyPrice).map(l=>l.grossCents).sort()).toEqual([1749,1750,1750,1750]);
  pricing.acceptPricing(token,acceptInput(eligible.id));
  const mixed=start(registered({quantities:[3,1]}).order).order;
  line(mixed.id,medium.serviceId,medium.prices[0]!.id,mixed.items[0]!.id);
  line(mixed.id,high.serviceId,high.prices[0]!.id,mixed.items[1]!.id);
  expect(pricing.reviewPricing(token,{orderId:mixed.id}).pricing.calculation!.grossCents).toBe(8996);
  const five=start(registered({quantities:[5]}).order).order;
  line(five.id,medium.serviceId,medium.prices[0]!.id);
  expect(pricing.reviewPricing(token,{orderId:five.id}).pricing.calculation!.grossCents).toBe(9995);
  const lone=start().order;
  line(lone.id,extra.serviceId,extra.prices[0]!.id);
  expect(pricing.getPricing(token,{orderId:lone.id}).issues.map(i=>i.code)).toContain('STUDIO_BASE');
  pricing.publishPrice(token,{serviceId:medium.serviceId,expectedVersion:1,kind:'B2C',unit:'pair',amount:'25',basis:'GROSS',taxConfigurationId:config.id,sourceNote:'TEST new tariff',active:true,commandId:id()});
  const frozen=pricing.getPricing(token,{orderId:eligible.id}).acceptance!.snapshot;
  expect(frozen.calculation.grossCents).toBe(7698);
  expect(frozen.lines.filter(l=>l.familyPrice)).toHaveLength(4);
 });
});

describe('catalog revisions and exact saved commercial terms',()=>{
 it('starts unseeded, distinguishes absent and empty drafts from free, and preserves frozen intake',()=>{expect(pricing.searchServices(token).items).toEqual([]);expect(pricing.listTaxConfigurations(token).items).toEqual([]);const {order}=registered();const before=orders.getOrder(token,{id:order.id});expect(pricing.getPricing(token,{orderId:order.id})).toMatchObject({draft:null,calculation:null,readyForReview:false});start(order);expect(pricing.getPricing(token,{orderId:order.id})).toMatchObject({calculation:null,readyForReview:false});const s=service();line(order.id,s.serviceId);const incomplete=pricing.getPricing(token,{orderId:order.id});expect(incomplete.calculation).toBeNull();expect(incomplete.issues.map(issue=>issue.code)).toContain('MISSING_PRICE');expect(()=>pricing.reviewPricing(token,{orderId:order.id})).toThrowError('CONDITIONS_INCOMPLETE');expect(()=>pricing.acceptPricing(token,{orderId:order.id,expectedVersion:incomplete.draft!.version,expectedOrderVersion:order.version,reviewDigest:'0'.repeat(64),agreementMethod:'in_person',agreementParty:'TEST customer',agreementBasis:'TEST incomplete price is not accepted',agreementConfirmed:true,commandId:id()})).toThrowError('CONDITIONS_INCOMPLETE');expect(count('commercial_acceptances')).toBe(0);expect(orders.getOrder(token,{id:order.id})).toEqual(before);});
 it('creates bilingual service, exact positive price revision and archive history without auto updating past versions',()=>{const s=service({nameDe:'TEST Müller Straße',nameRu:'TEST Очистка Ёлка'}),t=tax(),p=price(s.serviceId,'B2C','pair','19,99','GROSS',t.id);expect(pricing.searchServices(token,{query:'muller strasse'}).items[0]?.serviceId).toBe(s.serviceId);expect(pricing.searchServices(token,{query:'очистка елка'}).items[0]?.serviceId).toBe(s.serviceId);const second=pricing.publishPrice(token,{serviceId:s.serviceId,kind:'B2C',unit:'pair',expectedVersion:1,amount:'20.00',basis:'GROSS',taxConfigurationId:t.id,sourceNote:'TEST second',active:true,commandId:id()});expect(second.version).toBe(2);const history=pricing.priceHistory(token,{serviceId:s.serviceId,kind:'B2C',unit:'pair'});expect(history.items.map(p=>p.amountCents)).toEqual([2000,1999]);expect(history.items.map(p=>p.current)).toEqual([true,false]);expect(history.items[1]?.id).toBe(p.entityId);pricing.reviseService(token,{serviceId:s.serviceId,expectedVersion:1,...fields,status:'archived',commandId:id()});expect(pricing.searchServices(token).items).toEqual([]);expect(pricing.serviceHistory(token,{serviceId:s.serviceId}).items.map(r=>r.status)).toEqual(['archived','active']);expect(()=>price(s.serviceId,'B2C','pair','0')).toThrowError('INVALID_MONEY');});
 it('stores two individual scopes with different services, one Accepted and unchanged RS/AS/intake',()=>{const fixture=registered({quantities:[1,1]}),s1=service(),s2=service({direction:'protection',nameDe:'TEST Schutz',nameRu:'TEST Защита'}),p1=price(s1.serviceId,'B2C','pair','10.00'),p2=price(s2.serviceId,'B2C','pair','5.00');start(fixture.order);line(fixture.order.id,s1.serviceId,p1.entityId,fixture.order.items[0]!.id);line(fixture.order.id,s2.serviceId,p2.entityId,fixture.order.items[1]!.id);const before=orders.getOrder(token,{id:fixture.order.id}),input=acceptInput(before.id),receipt=pricing.acceptPricing(token,input),accepted=pricing.getPricing(token,{orderId:before.id});expect(accepted.order.lifecycle).toBe('Accepted');expect(accepted.calculation).toMatchObject({grossCents:1500,netCents:1260,taxCents:240});expect(accepted.order.number).toBe(before.number);expect(accepted.order.items).toEqual(before.items);expect(accepted.order.customerSnapshot).toEqual(before.customerSnapshot);expect(accepted.acceptance?.snapshot.customer).toEqual({id:before.customerSnapshot!.id,kind:'B2C',number:before.customer.number,displayName:before.customerSnapshot!.displayName});expect(accepted.acceptance?.snapshot).not.toHaveProperty('customer.email');expect(accepted.acceptance?.snapshot.agreement).toMatchObject({recordedBy:auth.getSession(token)!.employee.id,recordedAt:time,confirmed:true});expect(receipt.acceptanceId).toBe(accepted.acceptance?.id);expect(count('active_asset_visits')).toBe(2);expect(()=>pricing.removeLine(token,{orderId:before.id,expectedVersion:accepted.draft!.version,lineId:accepted.draft!.lines[0]!.id,commandId:id()})).toThrowError('IMMUTABLE_COMMERCIAL');});
 it('keeps B2B group30 and next20 separate, and mixed5+25 exactly30 pairs irrespective of services',()=>{const c=customer('B2B'),s=service(),p=price(s.serviceId,'B2B');for(const quantities of [[30],[20],[1,1,1,1,1,25]]){const {order}=registered({account:c,quantities});start(order);for(const item of order.items)line(order.id,s.serviceId,p.entityId,item.id);const checked=pricing.getPricing(token,{orderId:order.id});expect(checked.order.totals.pair).toBe(quantities.reduce((a,b)=>a+b,0));expect(checked.calculation?.grossCents).toBe(quantities.reduce((a,b)=>a+b,0)*1999);pricing.acceptPricing(token,acceptInput(order.id));}expect(count('orders')).toBe(3);expect(count('assets')).toBe(5);});
 it('requires Management override reason and makes manual/free prices protected against Reception edit, remove and refresh',async()=>{const fixture=ready(),current=pricing.getPricing(token,{orderId:fixture.order.id}),lineId=current.draft!.lines[0]!.id;const base={orderId:fixture.order.id,expectedVersion:current.draft!.version,lineId,source:'manual' as const,amount:'7.50',basis:'GROSS' as const,taxConfigurationId:fixture.price.entityId,reason:'',commandId:id()};expect(()=>pricing.setLinePrice(token,base)).toThrowError('INVALID_INPUT');const taxId=pricing.getService(token,{serviceId:fixture.service.serviceId}).prices[0]!.taxConfiguration.id;const receipt=pricing.setLinePrice(token,{...base,taxConfigurationId:taxId,reason:'TEST negotiated by Management'});const reception=await employee('reception',['Reception']);const seen=pricing.getPricing(reception.session.token,{orderId:fixture.order.id});expect(seen.draft?.lines[0]?.unitPriceCents).toBe(750);for(const method of ['removeLine','refreshLine'] as const)expect(()=>pricing[method](reception.session.token,{orderId:fixture.order.id,expectedVersion:receipt.version,lineId,commandId:id()})).toThrowError('FORBIDDEN');expect(()=>pricing.setLinePrice(reception.session.token,{...base,expectedVersion:receipt.version,taxConfigurationId:taxId,reason:'TEST forged'})).toThrowError('FORBIDDEN');const free=pricing.setLinePrice(token,{...base,expectedVersion:receipt.version,source:'free',amount:'0',taxConfigurationId:taxId,reason:'TEST explicit complimentary line',commandId:id()});const zero=pricing.getPricing(token,{orderId:fixture.order.id});expect(zero.calculation).toMatchObject({netCents:0,taxCents:0,grossCents:0});expect(zero.draft?.lines[0]?.source).toBe('free');expect(free.version).toBe(receipt.version+1);});
 it('requires explicit basis change confirmation and rejects forged quantity or totals authority',()=>{const f=ready(),current=pricing.getPricing(token,{orderId:f.order.id}),lineId=current.draft!.lines[0]!.id,taxId=current.draft!.lines[0]!.taxConfiguration!.id;const input={orderId:f.order.id,expectedVersion:current.draft!.version,lineId,source:'manual' as const,amount:'19.99',basis:'NET' as const,taxConfigurationId:taxId,reason:'TEST explicit net offer',commandId:id()};expect(()=>pricing.setLinePrice(token,input)).toThrowError('BASIS_CONFIRMATION_REQUIRED');expect(pricing.setLinePrice(token,{...input,basisChangeConfirmed:true}).version).toBe(current.draft!.version+1);expect(()=>pricing.addLine(token,{orderId:f.order.id,expectedVersion:4,orderItemId:f.order.items[0]!.id,serviceId:f.service.serviceId,quantity:999,commandId:id()} as never)).toThrowError('INVALID_INPUT');expect(()=>pricing.acceptPricing(token,{...acceptInput(f.order.id),grossCents:1} as never)).toThrowError('INVALID_INPUT');});
});

describe('scope completeness, stale review and immutable acceptance',()=>{
 it('refuses duplicate service by another command, foreign item/price and unit mismatch while preserving other lines',()=>{const f=ready({quantities:[1,1]}),other=registered(),s=service(),wrongPrice=price(s.serviceId,'B2B'),current=pricing.getPricing(token,{orderId:f.order.id});expect(()=>line(f.order.id,f.service.serviceId,f.price.entityId,f.order.items[0]!.id)).toThrowError('DUPLICATE_SERVICE');expect(()=>line(f.order.id,s.serviceId,wrongPrice.entityId)).toThrowError('INVALID_RELATION');expect(()=>line(f.order.id,s.serviceId,null,other.order.items[0]!.id)).toThrowError('NOT_FOUND');const piece=price(s.serviceId,'B2C','piece');expect(()=>line(f.order.id,s.serviceId,piece.entityId)).toThrowError('INVALID_RELATION');expect(pricing.getPricing(token,{orderId:f.order.id}).draft?.lines).toEqual(current.draft!.lines);});
 it('blocks incomplete scope, unknown tax and unsupported tax without treating them as zero',()=>{const f=registered({quantities:[1,1]}),s=service(),p=price(s.serviceId);start(f.order);const rejectDirectIncomplete=()=>{const current=pricing.getPricing(token,{orderId:f.order.id});expect(()=>pricing.acceptPricing(token,{orderId:f.order.id,expectedVersion:current.draft!.version,expectedOrderVersion:f.order.version,reviewDigest:'0'.repeat(64),agreementMethod:'phone',agreementParty:'TEST customer',agreementBasis:'TEST incomplete conditions must stay Registered',agreementConfirmed:true,commandId:id()})).toThrowError('CONDITIONS_INCOMPLETE');expect(count('commercial_acceptances')).toBe(0);expect(orders.getOrder(token,{id:f.order.id}).lifecycle).toBe('Registered');};rejectDirectIncomplete();const added=line(f.order.id,s.serviceId,p.entityId,f.order.items[0]!.id);expect(pricing.getPricing(token,{orderId:f.order.id}).calculation).toBeNull();expect(()=>pricing.reviewPricing(token,{orderId:f.order.id})).toThrowError('CONDITIONS_INCOMPLETE');rejectDirectIncomplete();line(f.order.id,s.serviceId,p.entityId,f.order.items[1]!.id);let view=pricing.getPricing(token,{orderId:f.order.id});pricing.setLinePrice(token,{orderId:f.order.id,expectedVersion:view.draft!.version,lineId:added.entityId,source:'manual',amount:'9',basis:'GROSS',taxConfigurationId:null,reason:'TEST unknown tax is not zero',commandId:id()});view=pricing.getPricing(token,{orderId:f.order.id});expect(view.calculation).toBeNull();expect(view.issues.map(x=>x.code)).toContain('MISSING_TAX');rejectDirectIncomplete();const unsupported=pricing.saveTaxConfiguration(token,{code:'TEST_UNSUPPORTED',expectedVersion:0,label:'TEST unsupported',mode:'unsupported',rate:null,reason:'TEST unsupported mode',active:true,commandId:id()});pricing.setLinePrice(token,{orderId:f.order.id,expectedVersion:view.draft!.version,lineId:added.entityId,source:'manual',amount:'9',basis:'GROSS',taxConfigurationId:unsupported.entityId,reason:'TEST incomplete terms',commandId:id()});expect(pricing.getPricing(token,{orderId:f.order.id}).issues.map(x=>x.code)).toContain('UNSUPPORTED_TAX');expect(()=>pricing.reviewPricing(token,{orderId:f.order.id})).toThrowError('CONDITIONS_INCOMPLETE');rejectDirectIncomplete();});
 it('keeps saved old price until explicit refresh and blocks changes after review before commit',()=>{const f=ready(),input=acceptInput(f.order.id),initial=pricing.getPricing(token,{orderId:f.order.id}),taxId=initial.draft!.lines[0]!.taxConfiguration!.id;const newPrice=pricing.publishPrice(token,{serviceId:f.service.serviceId,expectedVersion:1,kind:'B2C',unit:'pair',amount:'29.99',basis:'GROSS',taxConfigurationId:taxId,sourceNote:'TEST revised offer',active:true,commandId:id()});const stale=pricing.getPricing(token,{orderId:f.order.id});expect(stale.draft?.lines[0]?.unitPriceCents).toBe(1999);expect(stale.draft?.lines[0]?.stale).toBe(true);expect(()=>pricing.acceptPricing(token,input)).toThrowError('STALE_CONDITIONS');pricing.refreshLine(token,{orderId:f.order.id,expectedVersion:stale.draft!.version,lineId:stale.draft!.lines[0]!.id,priceVersionId:newPrice.entityId,commandId:id()});expect(pricing.getPricing(token,{orderId:f.order.id}).calculation?.grossCents).toBe(2999);expect(()=>pricing.acceptPricing(token,input)).toThrowError('CONFLICT');pricing.acceptPricing(token,acceptInput(f.order.id));const frozen=pricing.getPricing(token,{orderId:f.order.id}).acceptance;pricing.reviseService(token,{serviceId:f.service.serviceId,expectedVersion:1,...fields,nameDe:'TEST changed current name',status:'archived',commandId:id()});const taxRow=pricing.listTaxConfigurations(token).items[0]!;pricing.saveTaxConfiguration(token,{code:taxRow.code,expectedVersion:taxRow.version,label:'TEST changed rate',mode:'vat',rate:'7',reason:'TEST test revision',active:true,commandId:id()});const accepted=pricing.getPricing(token,{orderId:f.order.id});expect(accepted.acceptance).toEqual(frozen);expect(accepted.calculation?.grossCents).toBe(2999);expect(accepted.acceptance?.snapshot.lines[0]?.nameDe).toBe(fields.nameDe);});
 it('binds service and tax versions in review and seals renamed customer from intake, not live customer',()=>{const f=ready(),input=acceptInput(f.order.id),taxRow=pricing.listTaxConfigurations(token).items[0]!;pricing.saveTaxConfiguration(token,{code:taxRow.code,expectedVersion:1,label:'TEST new',mode:'vat',rate:'7',reason:'TEST revision',active:true,commandId:id()});expect(()=>pricing.acceptPricing(token,input)).toThrowError('STALE_CONDITIONS');const p=pricing.publishPrice(token,{serviceId:f.service.serviceId,expectedVersion:1,kind:'B2C',unit:'pair',amount:'19.99',basis:'GROSS',taxConfigurationId:pricing.listTaxConfigurations(token).items[0]!.id,sourceNote:'TEST updated tax',active:true,commandId:id()});let view=pricing.getPricing(token,{orderId:f.order.id});pricing.refreshLine(token,{orderId:f.order.id,expectedVersion:view.draft!.version,lineId:view.draft!.lines[0]!.id,priceVersionId:p.entityId,commandId:id()});const review=acceptInput(f.order.id);const account=customers.getCustomer(token,{kind:'B2C',id:f.order.customer.id});customers.updatePrivateCustomer(token,{id:account.id,expectedVersion:account.version,displayName:'TEST renamed live customer',commandId:id()});pricing.acceptPricing(token,review);view=pricing.getPricing(token,{orderId:f.order.id});expect(view.acceptance?.snapshot.customer.displayName).toBe(f.order.customerSnapshot!.displayName);expect(view.order.customer.displayName).toBe('TEST renamed live customer');expect(view.order.items[0]?.dueDate).toBe('2027-01-12');});
});

describe('direct acceptance guards after server review',()=>{
 it('rejects a service metadata revision or archive between valid review and commit without an Accepted snapshot',()=>{
  for(const change of ['metadata','archive'] as const){
   const f=ready(),reviewed=acceptInput(f.order.id),before=orders.getOrder(token,{id:f.order.id});
   pricing.reviseService(token,{serviceId:f.service.serviceId,expectedVersion:f.service.version,...fields,nameDe:change==='metadata'?'TEST revised after review':fields.nameDe,status:change==='archive'?'archived':'active',commandId:id()});
   const saved=pricing.getPricing(token,{orderId:f.order.id});expect(saved.draft?.lines[0]?.service.version).toBe(1);expect(saved.draft?.lines[0]?.unitPriceCents).toBe(1999);expect(saved.draft?.lines[0]?.stale).toBe(true);
   expect(()=>pricing.acceptPricing(token,reviewed)).toThrowError('STALE_CONDITIONS');expect(count('commercial_acceptances')).toBe(0);expect(orders.getOrder(token,{id:f.order.id})).toEqual(before);
  }
 });
 it('rejects blank or unchecked employee agreement in direct service calls without consuming the valid review',()=>{
  const f=ready(),reviewed=acceptInput(f.order.id),before=orders.getOrder(token,{id:f.order.id}),commandsBefore=count('pricing_commands');
  for(const invalid of [{agreementParty:''},{agreementBasis:'   '},{agreementConfirmed:false}]){
   expect(()=>pricing.acceptPricing(token,{...reviewed,...invalid,commandId:id()})).toThrowError('INVALID_INPUT');expect(count('commercial_acceptances')).toBe(0);expect(count('pricing_commands')).toBe(commandsBefore);expect(orders.getOrder(token,{id:f.order.id})).toEqual(before);
  }
  const receipt=pricing.acceptPricing(token,reviewed);expect(receipt.acceptanceId).not.toBeNull();expect(count('commercial_acceptances')).toBe(1);expect(orders.getOrder(token,{id:f.order.id}).lifecycle).toBe('Accepted');
 });
});

describe('fresh authority, replay and native atomic acceptance',()=>{
 it('F37 subtracts active service time from a norm, leaves pauses out, and stops estimating an overrun', async () => {
  const worker = await employee('f37-clock', ['ProcessingEmployee']);
  const {order,service} = ready({quantities:[2]});
  pricing.saveCapacity(token,{action:'norm',serviceId:service.serviceId,unit:'pair',minutes:5,previous:null});
  pricing.acceptPricing(token,acceptInput(order.id));
  startShift(worker.session.token);
  const view = () => db(c => readDaySummary(c,time).shiftPlan);
  const lot = db(c => readDaySummary(c,time).lots[0]!);
  const lineId = pricing.getPricing(token,{orderId:order.id}).acceptance!.snapshot.lines[0]!.id;
  const operate = (input: Record<string,unknown>) => processingAction(fixture.settings,runtimeInstanceId,worker.session.token,{
    ...input,lotId:lot.id,commandId:id(),
  },time);
  operate({action:'claim',expectedVersion:0});
  const task = (action:string, expectedVersion:number) => operate({action,lineId,expectedVersion,assignmentVersion:1,
    ...(action==='pause' ? {reason:'TEST waiting'} : {})});
  expect(view().orders[0]).toMatchObject({neededMinutes:10,bookedMinutes:null,risk:'unknown',reason:'noReservation'});
  task('start',0);
  time += 3 * 60_000;
  task('pause',1);
  time += 2 * 60_000;
  expect(view().orders[0]).toMatchObject({neededMinutes:7,candidateIds:[worker.account.id]});
  task('resume',2);
  time += 7 * 60_000;
  expect(view().orders[0]).toMatchObject({neededMinutes:null,risk:'unknown',reason:'noEstimate',candidateIds:[]});
  task('finish',3);
  expect(view().orders[0]).toMatchObject({neededMinutes:0,reason:'review',candidateIds:[]});
 });
 it('F37 cannot shift the spare minutes of an assigned 8-pair lot to its 22-pair sibling', async () => {
  const a = await employee('f37-22', ['ProcessingEmployee']);
  const b = await employee('f37-8', ['ProcessingEmployee']);
  const { order,service:care } = ready({quantities:[30]});
  const fee = service().serviceId;
  line(order.id,fee,price(fee).entityId);
  const feeLine = pricing.getPricing(token,{orderId:order.id}).draft!.lines.find(l => l.service.serviceId === fee)!;
  pricing.saveCapacity(token,{action:'norm',serviceId:care.serviceId,unit:'pair',minutes:3,previous:null});
  const window = (workerId:string, start:string, end:string) => pricing.saveCapacity(token,{action:'window',id:id(),
    workerId,start:'2027-01-12T'+start,end:'2027-01-12T'+end});
  window(a.account.id,'09:00','09:45');
  window(b.account.id,'09:45','10:30');
  pricing.acceptPricing(token,{...acceptInput(order.id),expressFeeLineIds:[feeLine.id]});
  const read = () => db(c => readDaySummary(c,time));
  const root = read().lots[0]!.id;
  processingAction(fixture.settings,runtimeInstanceId,token,{action:'split',lotId:root,expectedVersion:0,
    first:22,second:8,commandId:id()},time);
  expect(read().shiftPlan.orders[0]).toMatchObject({risk:'scheduled',neededMinutes:90,bookedMinutes:90});
  for (const lot of read().lots) {
    processingAction(fixture.settings,runtimeInstanceId,token,{action:'assign',lotId:lot.id,expectedVersion:0,
      targetId:lot.quantity === 22 ? a.account.id : b.account.id,commandId:id()},time);
  }
  // A's 66 minutes of work can use only 45. B's lot needs only 24 of its 45.
  expect(read().shiftPlan.orders[0]).toMatchObject({risk:'atRisk',reason:'shortfall',neededMinutes:90,bookedMinutes:69});
 });
 it('F37 counts simultaneous reserved labour only after a physical split and removes revoked workers', async () => {
  const at = (clock: string) => Date.parse('2027-01-12T' + clock + ':00+01:00');
  time = at('08:00');
  token = (await auth.login({login:'owner',password})).token;
  const a = await employee('f37-morning-a', ['ProcessingEmployee']);
  const b = await employee('f37-morning-b', ['ProcessingEmployee']);
  const care = service().serviceId, express = service().serviceId;
  const order = registered({quantities:[2]}).order;
  start(order);
  line(order.id, care, price(care).entityId);
  line(order.id, express, price(express).entityId);
  const fee = pricing.getPricing(token,{orderId:order.id}).draft!.lines.find(l => l.service.serviceId === express)!;
  pricing.saveCapacity(token,{action:'norm',serviceId:care,unit:'pair',minutes:30,previous:null});
  for (const worker of [a,b]) {
    startShift(worker.session.token);
    pricing.saveCapacity(token,{action:'window',id:id(),workerId:worker.account.id,
      start:'2027-01-12T09:00',end:'2027-01-12T09:30'});
  }
  pricing.acceptPricing(token,{...acceptInput(order.id),expressFeeLineIds:[fee.id]});
  // The accepted booking preserves its original planned duration even if the norm is edited later.
  pricing.saveCapacity(token,{action:'norm',serviceId:care,unit:'pair',minutes:5,previous:30});
  const view = (clock: string) => db(c => readDaySummary(c,at(clock)));
  const unsplit = view('08:45');
  expect(unsplit.shiftPlan.orders).toMatchObject([{risk:'atRisk',reason:'shortfall',neededMinutes:60,bookedMinutes:30}]);
  const lot = unsplit.lots[0]!;
  processingAction(fixture.settings,runtimeInstanceId,token,{action:'split',lotId:lot.id,expectedVersion:0,
    first:1,second:1,commandId:id()},time);
  const split = view('08:45').shiftPlan;
  expect(split.orders).toMatchObject([{risk:'scheduled',reason:'covered',neededMinutes:60,bookedMinutes:60}]);
  expect([...split.orders[0]!.candidateIds].sort()).toEqual([a.account.id,b.account.id].sort());
  expect(split.workers.every(w => w.spans.some(s => s.kind === 'booking' && s.itemId === order.items[0]!.id))).toBe(true);
  expect(view('09:10').shiftPlan.orders[0]).toMatchObject({risk:'atRisk',neededMinutes:60,bookedMinutes:40});
  db(c => c.prepare('UPDATE employee_accounts SET active=0 WHERE id=?').run(a.account.id));
  const short = view('08:45').shiftPlan;
  expect(short.workers.map(w => w.id)).toEqual([b.account.id]);
  expect(short.orders[0]).toMatchObject({risk:'atRisk',neededMinutes:60,bookedMinutes:30,candidateIds:[b.account.id]});
 });
 it('books two parallel masters once when two independent express orders compete for the same deadline',async()=>{
  const workerA=await employee('express-a',['ProcessingEmployee']),workerB=await employee('express-b',['ProcessingEmployee']);
  const care=service().serviceId,surcharge=service().serviceId,carePrice=price(care).entityId,feePrice=price(surcharge).entityId;
  const norm={action:'norm',serviceId:care,unit:'pair',minutes:30,previous:null};
  pricing.saveCapacity(token,norm);
  expect(()=>pricing.saveCapacity(token,{...norm,minutes:45})).toThrow('CONFLICT');
  function makeOrder(){
   const {order}=registered({quantities:[2]});start(order);line(order.id,care,carePrice);line(order.id,surcharge,feePrice);
   const fee=pricing.getPricing(token,{orderId:order.id}).draft!.lines.find(l=>l.service.serviceId===surcharge)!;
   return {...acceptInput(order.id),expressFeeLineIds:[fee.id]};
  }
  const commands=[makeOrder(),makeOrder()];
  function window(workerId:string,day:string,startTime:string,endTime:string){
   const windowId=id();pricing.saveCapacity(token,{action:'window',id:windowId,workerId,start:day+'T'+startTime,end:day+'T'+endTime});return windowId;
  }
  const day='2027-01-12';
  const incomplete=window(workerA.account.id,day,'08:00','08:15');
  window(workerB.account.id,day,'08:00','08:15');
  const quote=()=>pricing.forecast(token,{orderId:commands[0]!.orderId,expressFeeLineIds:commands[0]!.expressFeeLineIds})[0]!;
  expect(quote()).toMatchObject({needed:60,earliest:null,availableUnits:0});
  pricing.saveCapacity(token,{action:'close',id:incomplete});
  for(const worker of [workerA,workerB])window(worker.account.id,day,'09:00','09:30');
  expect(quote()).toMatchObject({earliest:day,availableUnits:2});
  const result=await Promise.all(commands.map(input=>childProcess([{method:'acceptPricing',input}])));
  expect(result.flat().filter(r=>r.ok)).toHaveLength(1);
  expect(result.flat().filter(r=>!r.ok).map(r=>r.code)).toEqual(['CAPACITY_CHANGED']);
  const winning=commands[result[0]![0]!.ok?0:1]!;
  expect(pricing.acceptPricing(token,winning).replayed).toBe(true);
  expect(db(c=>c.prepare('SELECT count(*) n,sum(units) units FROM express_bookings').get())).toEqual({n:2,units:2});
 },25000);

 it('serializes real processes editing the same draft and accepting it with different actors and commands',async()=>{const catalog=service(),rate=tax();price(catalog.serviceId,'B2C','pair','19.99','GROSS',rate.id);const priceEdits=['20','21'].map(amount=>({method:'publishPrice',input:{serviceId:catalog.serviceId,expectedVersion:1,kind:'B2C',unit:'pair',amount,basis:'GROSS',taxConfigurationId:rate.id,sourceNote:'TEST concurrent revision',active:true,commandId:id()}}));const priceRace=(await Promise.all(priceEdits.map(edit=>childProcess([edit])))).flat();expect(priceRace.filter(row=>row.ok)).toHaveLength(1);expect(priceRace.find(row=>!row.ok)?.code).toBe('CONFLICT');expect(pricing.priceHistory(token,{serviceId:catalog.serviceId,kind:'B2C',unit:'pair'}).items.map(p=>p.current)).toEqual([true,false]);const f=ready(),current=pricing.getPricing(token,{orderId:f.order.id}),s1=service(),s2=service();const edits=[s1,s2].map(service=>({method:'addLine',input:{orderId:f.order.id,expectedVersion:current.draft!.version,orderItemId:f.order.items[0]!.id,serviceId:service.serviceId,commandId:id()}}));const edited=(await Promise.all(edits.map(edit=>childProcess([edit])))).flat();expect(edited.filter(row=>row.ok)).toHaveLength(1);expect(edited.find(row=>!row.ok)?.code).toBe('CONFLICT');const incomplete=pricing.getPricing(token,{orderId:f.order.id}),extra=incomplete.draft!.lines.find(line=>line.service.serviceId!==f.service.serviceId)!;pricing.removeLine(token,{orderId:f.order.id,expectedVersion:incomplete.draft!.version,lineId:extra.id,commandId:id()});const reception=await employee('parallel-reception',['Reception']),commands=[acceptInput(f.order.id),acceptInput(f.order.id)];const receipts=(await Promise.all([childProcess([{method:'acceptPricing',input:commands[0]}]),childProcess([{method:'acceptPricing',input:commands[1]}],reception.session.token)])).flat();expect(receipts.every(row=>row.ok)).toBe(true);expect(new Set(receipts.map(row=>row.value?.acceptanceId)).size).toBe(1);expect(receipts.filter(row=>row.value?.alreadyAccepted)).toHaveLength(1);expect(count('commercial_acceptances')).toBe(1);expect(db(sqlite=>(sqlite.prepare("SELECT COUNT(*) AS n FROM pricing_events WHERE event_type='accepted'").get() as {n:number}).n)).toBe(1);},20_000);
 it('replays the exact immutable command, refuses changed payload and preserves expired known keys for365days',async()=>{const f=ready(),input=acceptInput(f.order.id),receipt=pricing.acceptPricing(token,input);expect(pricing.acceptPricing(token,input)).toEqual({...receipt,replayed:true});expect(()=>pricing.acceptPricing(token,{...input,agreementParty:'TEST different party'})).toThrowError('CONFLICT');const another=pricing.acceptPricing(token,{...input,commandId:id(),agreementParty:'TEST later acknowledgement'});expect(another.acceptanceId).toBe(receipt.acceptanceId);expect(another.alreadyAccepted).toBe(true);expect(count('commercial_acceptances')).toBe(1);time+=PRICING_REPLAY_MS+1;token=(await auth.login({login:'owner',password})).token;expect(()=>pricing.acceptPricing(token,input)).toThrowError('COMMAND_EXPIRED');expect(db(sqlite=>(sqlite.prepare('SELECT COUNT(*) AS n FROM pricing_commands WHERE command_id=?').get(input.commandId) as {n:number}).n)).toBe(1);expect(count('commercial_acceptances')).toBe(1);});
 it('denies Admin-only and processing pricing/catalog calls without an existence oracle and rejects revoked replay',async()=>{const f=ready(),input=acceptInput(f.order.id);pricing.acceptPricing(token,input);for(const [index,role] of (['Admin','ProcessingEmployee']as const).entries()){const worker=await employee(`denied-${index}`,[role]);for(const orderId of [f.order.id,id()])expect(()=>pricing.getPricing(worker.session.token,{orderId})).toThrowError('FORBIDDEN');expect(()=>pricing.searchServices(worker.session.token)).toThrowError('FORBIDDEN');expect(()=>pricing.listTaxConfigurations(worker.session.token)).toThrowError('FORBIDDEN');expect(()=>pricing.acceptPricing(worker.session.token,input)).toThrowError('FORBIDDEN');}const owner=auth.getSession(token)!.employee;await auth.updateEmployee(token,{id:owner.id,displayName:owner.displayName,locale:owner.locale,active:true,roles:['Admin'],expectedVersion:owner.version,commandId:id()});expect(()=>pricing.acceptPricing(token,input)).toThrowError('UNAUTHENTICATED');token=(await auth.login({login:'owner',password})).token;expect(()=>pricing.acceptPricing(token,input)).toThrowError('FORBIDDEN');});
 it('reauthorizes original override permission after manual line is refreshed or removed and actor becomesReception',async()=>{const f=ready(),s2=service(),p2=price(s2.serviceId);line(f.order.id,s2.serviceId,p2.entityId);const manager=await employee('manager-later-reception',['Management']);let view=pricing.getPricing(manager.session.token,{orderId:f.order.id});const first=view.draft!.lines.find(l=>l.service.serviceId===f.service.serviceId)!,second=view.draft!.lines.find(l=>l.service.serviceId===s2.serviceId)!;
  for(const item of [first,second]){view=pricing.getPricing(manager.session.token,{orderId:f.order.id});pricing.setLinePrice(manager.session.token,{orderId:f.order.id,expectedVersion:view.draft!.version,lineId:item.id,source:'manual',amount:'7.00',basis:'GROSS',taxConfigurationId:item.taxConfiguration!.id,reason:'TEST Management instruction',commandId:id()});}
  view=pricing.getPricing(manager.session.token,{orderId:f.order.id});const refresh={orderId:f.order.id,expectedVersion:view.draft!.version,lineId:first.id,priceVersionId:f.price.entityId,commandId:id()};pricing.refreshLine(manager.session.token,refresh);view=pricing.getPricing(manager.session.token,{orderId:f.order.id});const remove={orderId:f.order.id,expectedVersion:view.draft!.version,lineId:second.id,commandId:id()};pricing.removeLine(manager.session.token,remove);
  const employeeView=auth.getSession(manager.session.token)!.employee;await auth.updateEmployee(token,{id:employeeView.id,displayName:employeeView.displayName,locale:employeeView.locale,active:true,roles:['Reception'],expectedVersion:employeeView.version,commandId:id()});const fresh=await auth.login({login:employeeView.login,password:manager.password});expect(pricing.getPricing(fresh.token,{orderId:f.order.id}).draft?.lines[0]?.source).toBe('catalog');expect(()=>pricing.refreshLine(fresh.token,refresh)).toThrowError('FORBIDDEN');expect(()=>pricing.removeLine(fresh.token,remove)).toThrowError('FORBIDDEN');
 });
 it('rolls back a newly added line and draft version when its mandatory audit fails',()=>{const f=registered(),s=service();start(f.order);const before=pricing.getPricing(token,{orderId:f.order.id}),open=database.openAccessDatabase;vi.spyOn(database,'openAccessDatabase').mockImplementationOnce(settings=>{const connection=open(settings);connection.sqlite.exec("CREATE TEMP TRIGGER synthetic_line_audit_failure BEFORE INSERT ON main.pricing_events WHEN NEW.event_type='line-added' BEGIN SELECT RAISE(ABORT,'synthetic audit failure'); END");return connection;});expect(()=>line(f.order.id,s.serviceId)).toThrowError('STORAGE_UNAVAILABLE');const after=pricing.getPricing(token,{orderId:f.order.id});expect(after.draft).toEqual(before.draft);expect(count('commercial_lines')).toBe(0);});
 it('rolls back accepted snapshot, state, event and receipt when audit fails after snapshot creation',()=>{const f=ready(),input=acceptInput(f.order.id),open=database.openAccessDatabase,before=pricing.getPricing(token,{orderId:f.order.id}),commandCount=count('pricing_commands');vi.spyOn(database,'openAccessDatabase').mockImplementationOnce(settings=>{const connection=open(settings);connection.sqlite.exec("CREATE TEMP TRIGGER synthetic_accept_audit_failure BEFORE INSERT ON main.pricing_events WHEN NEW.event_type='accepted' BEGIN SELECT RAISE(ABORT,'synthetic audit failure'); END");return connection;});expect(()=>pricing.acceptPricing(token,input)).toThrowError('STORAGE_UNAVAILABLE');expect(count('commercial_acceptances')).toBe(0);expect(count('pricing_commands')).toBe(commandCount);expect(pricing.getPricing(token,{orderId:f.order.id})).toEqual(before);expect(orders.getOrder(token,{id:f.order.id}).lifecycle).toBe('Registered');expect(pricing.acceptPricing(token,input).alreadyAccepted).toBe(false);});
 it('observes native SQLITE_FULL and SQLITE_BUSY without leaving half an acceptance or changing holds',async()=>{const f=ready(),input=acceptInput(f.order.id),open=database.openAccessDatabase;let observedCode:string|undefined;vi.spyOn(database,'openAccessDatabase').mockImplementationOnce(settings=>{const connection=open(settings),prepare=connection.sqlite.prepare.bind(connection.sqlite);vi.spyOn(connection.sqlite,'prepare').mockImplementation(sql=>{const statement=prepare(sql);if(sql.startsWith('INSERT INTO commercial_acceptances')){const run=statement.run;statement.run=function(...args:unknown[]){try{return run.apply(this,args);}catch(error){observedCode=(error as {code?:string}).code;throw error;}};}return statement;});connection.sqlite.pragma('wal_checkpoint(TRUNCATE)');const pages=connection.sqlite.pragma('page_count',{simple:true}) as number;connection.sqlite.pragma(`max_page_count=${pages}`);connection.sqlite.exec(`CREATE TEMP TRIGGER synthetic_accept_full AFTER INSERT ON main.commercial_acceptances BEGIN INSERT INTO main.pricing_commands(actor_id,command_id,operation,required_permission,payload_digest,result_json,completed_at,expires_at) VALUES(NEW.recorded_by,'${id()}','synthetic-full','pricing:accept',printf('%064d',0),json_object('synthetic',hex(randomblob(1000000))),0,1); END`);return connection;});expect(()=>pricing.acceptPricing(token,input)).toThrowError('STORAGE_UNAVAILABLE');expect(observedCode).toBe('SQLITE_FULL');expect(count('commercial_acceptances')).toBe(0);expect(orders.getOrder(token,{id:f.order.id}).lifecycle).toBe('Registered');const locked=open(fixture.settings);locked.sqlite.exec('BEGIN IMMEDIATE');try{const result=await childProcess([{method:'acceptPricing',input}]);expect(result[0]?.ok).toBe(false);expect(result[0]?.code).toBe('STORAGE_UNAVAILABLE');}finally{locked.sqlite.exec('ROLLBACK');locked.close();}expect(count('commercial_acceptances')).toBe(0);expect(count('active_asset_visits')).toBe(1);},15_000);
 it('preserves firstAccept on restart and oldStage05 register replay without releasing AS or advancing counters',async()=>{const f=ready(),before=orders.getOrder(token,{id:f.order.id}),counters=db(sqlite=>sqlite.prepare('SELECT * FROM order_number_counters ORDER BY scope').all());pricing.acceptPricing(token,acceptInput(f.order.id));expect(orders.registerOrder(token,f.registerCommand)).toEqual({...f.registerReceipt,replayed:true});expect(orders.getOrder(token,{id:f.order.id}).lifecycle).toBe('Accepted');expect(db(sqlite=>sqlite.prepare('SELECT * FROM order_number_counters ORDER BY scope').all())).toEqual(counters);expect(count('active_asset_visits')).toBe(1);
  const customer=customers.getCustomer(token,{kind:'B2C',id:f.order.customer.id}),draft=orders.createDraft(token,{accountId:customer.id,kind:'B2C',commandId:id()});orders.addItem(token,{id:draft.orderId,expectedVersion:draft.version,mode:'existing',unit:'pair',quantity:1,assetId:before.items[0]!.assetId!,identityConfirmed:true,category:'footwear',description:'TEST same active physical pair',commandId:id()});expect(()=>orders.reviewOrder(token,{id:draft.orderId})).toThrowError('ASSET_ACTIVE');
  const restartAuth=createStaffAccess(fixture.settings,{runtimeInstanceId:'pricing-restarted',now:()=>time}),restartPricing=createOrderPricing(fixture.settings,{runtimeInstanceId:'pricing-restarted',now:()=>time});expect(()=>restartPricing.getPricing(token,{orderId:f.order.id})).toThrowError('UNAUTHENTICATED');const fresh=(await restartAuth.login({login:'owner',password})).token;expect(restartPricing.getPricing(fresh,{orderId:f.order.id}).acceptance?.snapshot.calculation.grossCents).toBe(1999);expect(restartPricing.getPricing(fresh,{orderId:f.order.id}).order.items).toEqual(before.items);
 });
});

it('07.1 projects a committed acceptance on a read-only connection and refuses an unknown envelope', async () => {
 const { readProcessingQueue } = await import('../../src/server/processing/queue');
 const { assertQueueSnapshot } = await import('../../src/server/processing/accepted-scope');
 const draft=orders.createDraft(token,{accountId:customer().id,kind:'B2C',commandId:id()});
 const read=()=>readProcessingQueue(fixture.settings,runtimeInstanceId,token,{},time);
 expect(read().total).toBe(0);
 const {order}=ready({quantities:[1,1]});expect(read().lots).toEqual([]);
 pricing.acceptPricing(token,acceptInput(order.id));
 const acceptance=pricing.getPricing(token,{orderId:order.id}).acceptance!;
 const observer=database.openReadonlyAccessDatabase(fixture.settings);
 try {
   const before=observer.sqlite.pragma('data_version',{simple:true});
   const first=read();expect(first.lots).toHaveLength(2);expect(read()).toEqual(first);
   expect(observer.sqlite.pragma('data_version',{simple:true})).toBe(before);
 } finally { observer.close(); }
 expect(orders.getOrder(token,{id:draft.orderId}).lifecycle).toBe('Draft');
 const head={draft_id:acceptance.draftId,draft_version:acceptance.draftVersion,order_version:acceptance.orderVersion,number:order.number!};
 expect(()=>assertQueueSnapshot({...acceptance.snapshot,orderId:id()},order.id,head)).toThrow('STORAGE_UNAVAILABLE');
 expect(()=>assertQueueSnapshot(Object.assign({},acceptance.snapshot,{schemaVersion:2}),order.id,head)).toThrow('STORAGE_UNAVAILABLE');
});

it('07.2 independent processes arbitrate claim/claim and split/claim; exact retries, per-leaf ownership and totals survive reopen',async()=>{
 const {processingAction:act}=await import('../../src/server/processing/responsibility');
 const {readProcessingQueue:read}=await import('../../src/server/processing/queue');
 const {concurrentProcessing:race}=await import('../support/processing-race');
 const a=await employee('worker-a',['ProcessingEmployee']),b=await employee('worker-b',['ProcessingEmployee']);
 const scope=ready({kind:'B2B',quantities:[30,30,30]});pricing.acceptPricing(token,acceptInput(scope.order.id));
 const accepted=pricing.getPricing(token,{orderId:scope.order.id}).acceptance;
 const queue=(t=token,params={})=>read(fixture.settings,runtimeInstanceId,t,params,time);
 const op=(t:string,input:Record<string,unknown>)=>act(fixture.settings,runtimeInstanceId,t,input,time);
 const [one,two,three]=queue().lots;
 const claim=(lotId:string)=>({action:'claim' as const,lotId,expectedVersion:0,commandId:id()});
 const split=(lotId:string)=>({action:'split' as const,lotId,expectedVersion:0,commandId:id(),first:22,second:8});
 const calls=[{token:a.session.token,input:claim(one!.id)},{token:b.session.token,input:claim(one!.id)}];
 const r=await race(fixture.settings,runtimeInstanceId,time,calls);
 expect(r.map(x=>x.ok).sort()).toEqual([false,true]);expect(r.find(x=>!x.ok)?.code).toBe('NOT_AVAILABLE');
 const index=r.findIndex(x=>x.ok),winner=calls[index]!,loser=index===0?b:a;
 expect(op(winner.token,winner.input)).toMatchObject({version:1,commandId:winner.input.commandId});
 expect(queue(loser.session.token,{query:one!.orderNumber}).lots.some(l=>l.id===one!.id)).toBe(false);
 const transfer={action:'transfer',lotId:one!.id,targetId:loser.account.id,reason:'TEST next shift',commandId:id(),expectedVersion:1};
 op(token,transfer);expect(()=>op(winner.token,winner.input)).toThrow('NOT_AVAILABLE');expect(()=>op(winner.token,{action:'history',lotId:one!.id})).toThrow('NOT_AVAILABLE');
 expect(op(token,transfer)).toMatchObject({version:2});expect(()=>op(token,{...transfer,reason:'changed'})).toThrow('CONFLICT');
 expect(()=>op(token,{...split(two!.id),second:7})).toThrow('SPLIT_NOT_ALLOWED');
 const division=split(two!.id);const receipt=op(token,division);expect(op(token,division)).toEqual(receipt);
 const halves=queue().lots.filter(l=>l.position===two!.position);
 expect(halves.map(l=>l.quantity)).toEqual([22,8]);expect(halves[0]!.services).toEqual(halves[1]!.services);
 expect(await race(fixture.settings,runtimeInstanceId,time,[{token:a.session.token,input:claim(halves[0]!.id)},{token:b.session.token,input:claim(halves[1]!.id)}])).toMatchObject([{ok:true},{ok:true}]);
 const other=await race(fixture.settings,runtimeInstanceId,time,[{token:token,input:split(three!.id)},{token:a.session.token,input:claim(three!.id)}]);
 expect(other.map(x=>x.ok).sort()).toEqual([false,true]);
 const summary=orders.getOrder(token,{id:scope.order.id}).processing!;
 expect(summary.pairs).toBe(90);expect(summary.pieces).toBe(0);expect(summary.lots).toBe(other[0]!.ok?5:4);
 expect(pricing.getPricing(token,{orderId:scope.order.id}).acceptance).toEqual(accepted);
 expect(queue().lots.reduce((v,l)=>v+l.quantity,0)).toBe(90);
 expect(()=>act(fixture.settings,runtimeInstanceId,token,{...division,action:'split',first:21,second:9},time)).toThrow('CONFLICT');
},20000);

it('07.2 keeps assignments through a new runtime and recovers a disabled assignee with an audited transfer',async()=>{
 const {processingAction:act}=await import('../../src/server/processing/responsibility');
 const {readProcessingQueue:read}=await import('../../src/server/processing/queue');
 const a=await employee('assigned-worker',['ProcessingEmployee']),b=await employee('replacement',['ProcessingEmployee']);
 const job=ready({kind:'B2B',quantities:[30],unit:'piece'});pricing.acceptPricing(token,acceptInput(job.order.id));
 const lot=read(fixture.settings,runtimeInstanceId,token,{},time).lots[0]!;
 const assign={action:'assign',lotId:lot.id,expectedVersion:0,commandId:id(),targetId:a.account.id};
 act(fixture.settings,runtimeInstanceId,token,assign,time);
 const otherRuntime=id(), restarted=createStaffAccess(fixture.settings,{runtimeInstanceId:otherRuntime,now:()=>time,policy:{idleMs:15*60_000}});
 const newToken=(await restarted.login({login:'owner',password})).token;
 expect(read(fixture.settings,otherRuntime,newToken,{},time).lots[0]).toMatchObject({version:1,quantity:30,unit:'piece',assignee:a.account.displayName});
 const person=(await restarted.login({login:'assigned-worker',password:a.password})).session.employee;
 await restarted.updateEmployee(newToken,{id:person.id,displayName:person.displayName,roles:person.roles,locale:person.locale,active:false,expectedVersion:person.version,commandId:id()});
 expect(()=>read(fixture.settings,runtimeInstanceId,a.session.token,{},time)).toThrow();
 const op=(body:Record<string,unknown>)=>act(fixture.settings,otherRuntime,newToken,body,time);
 expect(op({action:'targets',lotId:lot.id})).not.toContainEqual({id:a.account.id,name:a.account.displayName});
 const next={action:'transfer',lotId:lot.id,expectedVersion:1,commandId:id(),targetId:b.account.id,reason:'New shift'};
 expect(()=>op({...next,reason:' '})).toThrow('INVALID_INPUT');
 op(next);expect(op({action:'history',lotId:lot.id})).toMatchObject({events:[
  {version:2,actor:'TEST owner',fromName:a.account.displayName,toName:b.account.displayName,reason:'New shift'},
  {version:1,fromName:null,toName:a.account.displayName}]});
 expect(op({action:'progress',orderId:job.order.id})).toMatchObject({lots:1,pairs:0,pieces:30,assigned:1});
 expect(()=>op({...next,expectedVersion:2,commandId:id(),targetId:a.account.id})).toThrow('INVALID_TARGET');
});

it('07.3 parallel 22 and 8: ten waiting minutes, 20+10 active for A, 12+8 active for B, pauses excluded',async()=>{
 const {processingAction}=await import('../../src/server/processing/responsibility');
 const {readProcessingQueue}=await import('../../src/server/processing/queue');
 const {concurrentProcessing}=await import('../support/processing-race');
 const a=await employee('work-a',['ProcessingEmployee']),b=await employee('work-b',['ProcessingEmployee']);
 startShift(a.session.token);startShift(b.session.token);
 const order=ready({kind:'B2B',quantities:[30]}).order;
 pricing.acceptPricing(token,acceptInput(order.id));
 const accepted=pricing.getPricing(token,{orderId:order.id}).acceptance;
 const base=time,minute=60_000;
 const at=(n:number)=>{
  const until=base+n*minute;
  while(time<until){time=Math.min(time+5*minute,until);for(const t of [token,a.session.token,b.session.token])expect(auth.getSession(t,{touch:true})).not.toBeNull();}
 };
 const read=(t=token)=>readProcessingQueue(fixture.settings,runtimeInstanceId,t,{},time).lots;
 const act=(t:string,input:Record<string,unknown>)=>processingAction(fixture.settings,runtimeInstanceId,t,input,time);
 const root=read()[0]!;
 act(token,{action:'split',lotId:root.id,expectedVersion:0,first:22,second:8,commandId:id()});
 const [large,small]=read(),lineId=root.services[0]!.lineId;
 for(const [lotId,t] of [[large!.id,a.session.token],[small!.id,b.session.token]] as const)
  act(t,{action:'claim',lotId,commandId:id(),expectedVersion:0});
 const cmd=(lotId:string,action:'start'|'pause'|'resume'|'finish',expectedVersion:number,reason?:string)=>({
  lotId,lineId,action,expectedVersion,assignmentVersion:1,commandId:id(),...(reason?{reason}:{})});
 const workA=(action:'start'|'pause'|'resume'|'finish',version:number,reason?:string)=>cmd(large!.id,action,version,reason);
 const workB=(action:'start'|'pause'|'resume'|'finish',version:number,reason?:string)=>cmd(small!.id,action,version,reason);
 expect(()=>act(a.session.token,workA('finish',0))).toThrow('CONFLICT');
 expect(()=>act(b.session.token,workA('start',0))).toThrow('NOT_AVAILABLE');
 expect(()=>act(a.session.token,{...workA('start',0),lineId:id()})).toThrow('NOT_AVAILABLE');
 at(10);
 const concurrent=await concurrentProcessing(fixture.settings,runtimeInstanceId,time,[
  {token:a.session.token,input:workA('start',0)},{token:b.session.token,input:workB('start',0)}]);
 expect(concurrent).toMatchObject([{ok:true},{ok:true}]);
 at(22);
 expect(()=>act(b.session.token,workB('pause',1,'  '))).toThrow('INVALID_INPUT');
 act(b.session.token,workB('pause',1,'Material bereitstellen'));
 at(30);
 const pause=workA('pause',1,'Trocknen');const saved=act(a.session.token,pause);
 at(38);
 expect(act(a.session.token,pause)).toEqual(saved);
 expect(()=>act(a.session.token,{...pause,reason:'different'})).toThrow('CONFLICT');
 expect(()=>act(a.session.token,workA('finish',2))).toThrow('CONFLICT');
 act(b.session.token,workB('resume',2));
 at(45);act(a.session.token,workA('resume',2));
 at(46);act(b.session.token,workB('finish',3));
 at(55);act(a.session.token,workA('finish',3));
 const [viewA,viewB]=read();
 expect(viewA!.treatments[lineId]).toMatchObject({version:4,state:'finished',workers:[{name:a.account.displayName,closedMs:30*minute,activeSince:null}]});
 expect(viewB!.treatments[lineId]).toMatchObject({version:4,state:'finished',workers:[{name:b.account.displayName,closedMs:20*minute,activeSince:null}]});
 expect(()=>act(a.session.token,workA('finish',4))).toThrow('CONFLICT');
 expect(orders.getOrder(token,{id:order.id}).processing).toMatchObject({lots:2,pairs:30,work:{finished:2,required:2,running:0,paused:0}});
 expect(pricing.getPricing(token,{orderId:order.id}).acceptance).toEqual(accepted);
},20000);

it('07.3 one personal clock across lots, recovery pause, transfer and restart keep the original performer',async()=>{
 const {processingAction}=await import('../../src/server/processing/responsibility');
 const {readProcessingQueue}=await import('../../src/server/processing/queue');
 const {concurrentProcessing}=await import('../support/processing-race');
 const a=await employee('clock-a',['ProcessingEmployee']),b=await employee('clock-b',['ProcessingEmployee']);
 startShift(a.session.token);startShift(b.session.token);
 const order=ready({quantities:[1,1]}).order;pricing.acceptPricing(token,acceptInput(order.id));
 const rows=readProcessingQueue(fixture.settings,runtimeInstanceId,token,{},time).lots;
 const act=(t:string,body:Record<string,unknown>)=>processingAction(fixture.settings,runtimeInstanceId,t,body,time);
 for(const lot of rows)act(a.session.token,{action:'claim',lotId:lot.id,commandId:id(),expectedVersion:0});
 const starts=rows.map(lot=>({action:'start' as const,lineId:lot.services[0]!.lineId,lotId:lot.id,expectedVersion:0,assignmentVersion:1,commandId:id()}));
 const r=await concurrentProcessing(fixture.settings,runtimeInstanceId,time,starts.map(input=>({token:a.session.token,input})));
 expect(r.map(x=>x.ok).sort()).toEqual([false,true]);expect(r.find(x=>!x.ok)?.code).toBe('WORKER_BUSY');
 const start=starts[r.findIndex(x=>x.ok)]!;
 const transfer={action:'transfer',lotId:start.lotId,targetId:b.account.id,reason:'Übergabe',commandId:id(),expectedVersion:1};
 expect(()=>act(token,transfer)).toThrow('PAUSE_REQUIRED');
 const person=auth.getSession(a.session.token)!.employee;
 await auth.updateEmployee(token,{id:person.id,displayName:person.displayName,roles:person.roles,locale:person.locale,active:false,expectedVersion:person.version,commandId:id()});
 time+=4*60_000;
 act(token,{...start,action:'pause',reason:'Schichtende',commandId:id(),expectedVersion:1});
 act(token,transfer);
 expect(()=>act(a.session.token,start)).toThrow();
 time+=3*60_000;const resume={...start,action:'resume',expectedVersion:2,assignmentVersion:2,commandId:id()};
 act(b.session.token,resume);
 const boot=id(),next=createStaffAccess(fixture.settings,{runtimeInstanceId:boot,now:()=>time,policy:{idleMs:15*60_000}});
 const logged=await next.login({login:'clock-b',password:b.password});
 time+=6*60_000;
 const stop={...resume,action:'finish' as const,expectedVersion:3,commandId:id()};
 expect(await concurrentProcessing(fixture.settings,boot,time,[{token:logged.token,input:stop}])).toMatchObject([{ok:true}]);
 const summary=readProcessingQueue(fixture.settings,runtimeInstanceId,token,{},time).lots.find(l=>l.id===start.lotId)!.treatments[start.lineId]!;
 expect(summary.workers).toEqual([{name:a.account.displayName,closedMs:240000,activeSince:null},{name:b.account.displayName,closedMs:360000,activeSince:null}]);
 const hist=act(token,{action:'work-history',lotId:start.lotId,lineId:start.lineId});
 expect(hist).toEqual(expect.arrayContaining([expect.objectContaining({action:'pause',actor:'TEST owner',performer:a.account.displayName,reason:'Schichtende',creditMs:240000})]));
 expect(readProcessingQueue(fixture.settings,boot,logged.token,{},time).lots.find(l=>l.id===start.lotId)!.treatments[start.lineId]!.workers).toEqual([summary.workers[1]]);
},20000);

it('07.3 two agreed services on one physical lot cannot run together; the saved completion covers only its line',async()=>{
 const {processingAction}=await import('../../src/server/processing/responsibility');
 const {readProcessingQueue}=await import('../../src/server/processing/queue');
 startShift();
 const visit=ready();const extra=service({nameDe:'Schutz',nameRu:'Защита'});const extraPrice=price(extra.serviceId);
 line(visit.order.id,extra.serviceId,extraPrice.entityId);pricing.acceptPricing(token,acceptInput(visit.order.id));
 const lot=readProcessingQueue(fixture.settings,runtimeInstanceId,token,{},time).lots[0]!;
 const act=(body:Record<string,unknown>)=>processingAction(fixture.settings,runtimeInstanceId,token,body,time);
 act({action:'claim',lotId:lot.id,expectedVersion:0,commandId:id()});
 const first={action:'start',lotId:lot.id,lineId:lot.services[0]!.lineId,commandId:id(),assignmentVersion:1,expectedVersion:0};
 const second={...first,commandId:id(),lineId:lot.services[1]!.lineId};
 time+=10000;
 act(first);
 expect(()=>act(second)).toThrow('LOT_BUSY');
 const finish={...first,action:'finish',commandId:id(),expectedVersion:1};
 time-=1000;expect(()=>act(finish)).toThrow('CLOCK_CONFLICT');
 time+=4000;act(finish);expect(act(finish)).toMatchObject({version:2});
 expect(()=>act({...finish,action:'pause',reason:'different'})).toThrow('CONFLICT');
 act(second);
 expect(orders.getOrder(token,{id:visit.order.id}).processing?.work).toEqual({required:2,finished:1,paused:0,running:1});
});

it('F49: independent supervisor decisions race once, retries keep the same result and a clock rollback cannot credit waiting',async()=>{
 const {processingAction}=await import('../../src/server/processing/responsibility');
 const {readProcessingQueue}=await import('../../src/server/processing/queue');
 const {concurrentProcessing}=await import('../support/processing-race');
 const senior=await employee('review-supervisor',['Management']);
 const other=await employee('review-other',['Management']);
 startShift();
 const {order}=ready();
 pricing.acceptPricing(token,acceptInput(order.id));
 const current=()=>readProcessingQueue(fixture.settings,runtimeInstanceId,token,{},time).lots[0]!;
 const lot=current();
 const act=(session:string,body:Record<string,unknown>)=>processingAction(fixture.settings,runtimeInstanceId,session,body,time);
 act(token,{action:'claim',lotId:lot.id,commandId:id(),expectedVersion:0});
 const line={lotId:lot.id,lineId:lot.services[0]!.lineId,assignmentVersion:1};
 act(token,{...line,action:'start',expectedVersion:0,commandId:id()});
 time+=12000;
 const stop={...line,action:'stop-review',expectedVersion:1,reason:'Material reaction',commandId:id()};
 expect(act(token,stop)).toEqual(act(token,stop));
 const review=current().review!;
 const decision={action:'decide-stop',lotId:lot.id,reviewId:review.id,decision:'release',note:'Use a dry brush',commandId:id()} as const;
 expect(()=>act(token,decision)).toThrow('SELF_REVIEW');
 const resume={...line,action:'resume',expectedVersion:2,commandId:id()};
 expect(()=>act(token,resume)).toThrow('REVIEW_REQUIRED');
 time+=240000;
 const contenders=[{token:senior.session.token,input:decision},{token:other.session.token,input:{...decision,commandId:id()}}];
 const results=await concurrentProcessing(fixture.settings,runtimeInstanceId,time,contenders);
 expect(results.filter(r=>r.ok)).toHaveLength(1);
 const winner=contenders[results.findIndex(r=>r.ok)]!;
 expect(act(winner.token,winner.input)).toMatchObject({reviewId:review.id,decision:'release'});
 expect(current().review!.steps).toHaveLength(2);
 time-=1;
 expect(()=>act(token,resume)).toThrow('CLOCK_CONFLICT');
 time+=1;
 act(token,resume);
 time+=5000;
 act(token,{...line,action:'finish',expectedVersion:3,commandId:id()});
 expect(current().treatments[line.lineId]!.workers[0]!.closedMs).toBe(17000);
},20000);

it('07.4 freezes actual contributors after transfer, requires explicit self-review, commits one decision on competing screens',async()=>{
 const {processingAction}=await import('../../src/server/processing/responsibility');
 const {readProcessingQueue}=await import('../../src/server/processing/queue');
 const {concurrentProcessing}=await import('../support/processing-race');
 const worker=await employee('qc-worker',['ProcessingEmployee']);
 startShift();startShift(worker.session.token);
 const {order}=ready();pricing.acceptPricing(token,acceptInput(order.id));
 const current=()=>readProcessingQueue(fixture.settings,runtimeInstanceId,token,{},time).lots[0]!;
 const act=(session:string,body:Record<string,unknown>)=>processingAction(fixture.settings,runtimeInstanceId,session,body,time);
 const lot=current(),lineId=lot.services[0]!.lineId;
 const base={lotId:lot.id,lineId,assignmentVersion:1};
 const quality=(action:'qc-submit'|'qc-pass'|'qc-return')=>{const row=current();return {action,lotId:lot.id,commandId:id(),assignmentVersion:row.version,expectedVersion:row.quality.version,scopeKey:row.quality.scopeKey};};
 act(token,{action:'claim',lotId:lot.id,commandId:id(),expectedVersion:0});
 expect(()=>act(token,quality('qc-submit'))).toThrow('CONFLICT');
 act(token,{...base,action:'start',commandId:id(),expectedVersion:0});time+=3000;
 act(token,{...base,action:'pause',reason:'Schichtwechsel',commandId:id(),expectedVersion:1});
 act(token,{action:'transfer',lotId:lot.id,targetId:worker.account.id,reason:'Schichtwechsel',commandId:id(),expectedVersion:1});
 act(worker.session.token,{...base,assignmentVersion:2,action:'resume',commandId:id(),expectedVersion:2});time+=2000;
 act(worker.session.token,{...base,assignmentVersion:2,action:'finish',commandId:id(),expectedVersion:3});
 const submit=quality('qc-submit');act(worker.session.token,submit);
 expect(current().quality.selfReview).toBe(true);
 expect(()=>act(token,quality('qc-pass'))).toThrow('CONFLICT');
 expect(()=>act(worker.session.token,quality('qc-pass'))).toThrow('FORBIDDEN');
 const q=quality('qc-return');
 for(const detail of [{lines:[],reason:'Issue',instruction:'Redo',selfReason:'Solo'},
  {lines:[id()],reason:'Issue',instruction:'Redo',selfReason:'Solo'},
  {lines:[lineId],reason:' ',instruction:'Redo',selfReason:'Solo'},
  {lines:[lineId],reason:'Issue',instruction:' ',selfReason:'Solo'}]){
  expect(()=>act(token,{...q,detail})).toThrow('INVALID_INPUT');
 }
 const pass={...quality('qc-pass'),detail:{selfReason:'Nur eine prüfberechtigte Person im Dienst'}};
 const raced=await concurrentProcessing(fixture.settings,runtimeInstanceId,time,[
  {token,input:pass},{token,input:{...pass,commandId:id()}}]);
 expect(raced.filter(v=>v.ok)).toHaveLength(1);
 expect(raced.filter(v=>!v.ok)).toEqual([{ok:false,code:'CONFLICT'}]);
 expect(act(worker.session.token,submit)).toMatchObject({version:1}); // exact replay cannot reopen the passed leaf
 expect(current().quality.stage).toBe('ready');
 expect(act(token,{action:'qc-history',lotId:lot.id})).toMatchObject([{kind:'qc-pass',selfReason:pass.detail.selfReason},{kind:'qc-submit'}]);
 expect(()=>act(token,{action:'transfer',lotId:lot.id,targetId:worker.account.id,reason:'late',commandId:id(),expectedVersion:2})).toThrow('CONFLICT');
 expect(db(c=>c.prepare('SELECT COUNT(*) n FROM active_asset_visits').get())).toEqual({n:1});
 expect(()=>db(c=>c.exec('UPDATE quality_events SET occurred_at=0'))).toThrow('QC_IMMUTABLE');
},20000);

it('07.5 rolls back split and QC facts under actual SQLite pressure and permits one exact retry',async()=>{
 const {processingAction}=await import('../../src/server/processing/responsibility');
 const {readProcessingQueue}=await import('../../src/server/processing/queue');
 const {order}=ready({kind:'B2B',quantities:[30]});
 pricing.acceptPricing(token,acceptInput(order.id));
 const act=(body:Record<string,unknown>)=>processingAction(fixture.settings,runtimeInstanceId,token,body,time);
 const queue=()=>readProcessingQueue(fixture.settings,runtimeInstanceId,token,{},time).lots;
 const root=queue()[0]!;
 const split={action:'split',first:22,second:8,lotId:root.id,expectedVersion:0,commandId:id()};
 const open=database.openAccessDatabase;
 startShift();
 function fullAfterInsert(table:'processing_events'|'quality_events'){
  vi.spyOn(database,'openAccessDatabase').mockImplementationOnce(settings=>{
   const connection=open(settings),sqlite=connection.sqlite;
   const pages=sqlite.pragma('page_count',{simple:true});
   sqlite.pragma('max_page_count='+pages);
   // Allocating pages after the candidate fact tests rollback of the entire outer transaction.
   sqlite.exec(`CREATE TEMP TRIGGER fill_test AFTER INSERT ON main.${table} BEGIN
    INSERT INTO pricing_commands(actor_id,command_id,operation,required_permission,payload_digest,result_json,completed_at,expires_at)
    VALUES(NEW.actor_id,'${id()}','TEST','pricing:accept',printf('%064d',0),json_object('pressure',hex(randomblob(1048576))),0,1); END`);
   return connection;
  });
 }
 fullAfterInsert('processing_events');
 expect(()=>act(split)).toThrow(expect.objectContaining({code:'SQLITE_FULL'}));
 expect(queue().map(row=>row.quantity)).toEqual([30]);
 expect(act(split)).toEqual(act(split));
 const lot=queue()[0]!;
 act({action:'claim',lotId:lot.id,expectedVersion:0,commandId:id()});
 for(const [i,action] of ['start','finish'].entries())act({action,lotId:lot.id,lineId:lot.services[0]!.lineId,assignmentVersion:1,expectedVersion:i,commandId:id()});
 const decision=(action:string)=>{
  const row=queue()[0]!;
  return {action,lotId:row.id,assignmentVersion:row.version,expectedVersion:row.quality.version,scopeKey:row.quality.scopeKey,commandId:id()};
 };
 act(decision('qc-submit'));
 const pass={...decision('qc-pass'),detail:{selfReason:'TEST solo shift'}};
 const lock=open(fixture.settings);
 try{
  lock.sqlite.exec('BEGIN IMMEDIATE');
  vi.spyOn(database,'openAccessDatabase').mockImplementationOnce(settings=>{
   const c=open(settings);c.sqlite.pragma('busy_timeout=50');return c;
  });
  expect(()=>act(pass)).toThrow(expect.objectContaining({code:'SQLITE_BUSY'}));
 }finally{if(lock.sqlite.inTransaction)lock.sqlite.exec('ROLLBACK');lock.close();}
 fullAfterInsert('quality_events');
 expect(()=>act(pass)).toThrow(expect.objectContaining({code:'SQLITE_FULL'}));
 expect(queue()[0]!.quality.stage).toBe('review');
 expect(db(c=>c.prepare('SELECT count(*) n FROM quality_events').get())).toEqual({n:1});
 expect(act(pass)).toEqual(act(pass));
 expect(queue()[0]!.quality.stage).toBe('ready');
 expect(db(c=>c.prepare('SELECT count(*) n FROM quality_events').get())).toEqual({n:2});
});

async function desk(){
  startShift();
  const {processingAction}=await import('../../src/server/processing/responsibility');
  const {readProcessingQueue}=await import('../../src/server/processing/queue');
  type Board=import('../../src/pickup/pickup-contract').PickupOrder;
  const act=(body:Record<string,unknown>,session=token)=>processingAction(fixture.settings,runtimeInstanceId,session,body,time);
  const board=(orderId:string)=>act({action:'pickup-order',orderId}) as Board;
  const queue=(number:string)=>readProcessingQueue(fixture.settings,runtimeInstanceId,token,{query:number},time).lots;
  function approve(number:string,tag:string){
   const row=()=>queue(number).find(l=>l.tag===tag)!;
   const leaf=row();
   act({action:'claim',lotId:leaf.id,expectedVersion:0,commandId:id()});
   for(const service of leaf.services){
    for(const [i,action] of ['start','finish'].entries())act({action,lotId:leaf.id,lineId:service.lineId,assignmentVersion:1,expectedVersion:i,commandId:id()});
   }
   for(const action of ['qc-submit','qc-pass']){
    const current=row();
    act({action,lotId:leaf.id,assignmentVersion:1,expectedVersion:current.quality.version,scopeKey:current.quality.scopeKey,commandId:id(),...(action==='qc-pass'?{detail:{selfReason:'TEST solo shift'}}:{})});
   }
  }
  return {act,board,queue,approve};
 }

describe('08 physical custody and permanent numbering',()=>{
 it('numbers labels on registration, inherits a physical placement on split and keeps the other eight on their shelf',async()=>{
  const {act,board,queue,approve}=await desk();
  const receptionist=await employee('pickup-desk',['Reception']), worker=await employee('pickup-work',['ProcessingEmployee']);
  const intake=ready({kind:'B2B',quantities:[30]});
  const orderId=intake.order.id;
  const root=board(orderId).lots[0]!;
  const shelf={action:'pickup-new-location',commandId:id(),name:'Eingang · СЕВЕР · Übergröße'};
  const location=act(shelf) as {code:string};
  for(const query of ['север','ubergrosse','p-0002'])expect(act({action:'pickup-locations',query})).toMatchObject([{code:'P-0002'}]);
  expect(()=>act({action:'pickup-scan',tag:'T-000001-96'})).toThrow('INVALID_TAG');
  expect(location.code).toBe('P-0002');expect(act(shelf)).toEqual(location);
  expect(()=>act({...shelf,name:'Changed'})).toThrow('CONFLICT');
  expect(()=>act({...shelf,commandId:id()},receptionist.session.token)).toThrow('FORBIDDEN');
  expect(()=>act({action:'pickup-scan',tag:root.tag},worker.session.token)).toThrow('FORBIDDEN');
  const place={action:'pickup-place',commandId:id(),orderId,tag:root.tag,shelf:location.code,expectedVersion:root.placementVersion};
  act(place,receptionist.session.token);
  expect(root.tag).toBe('T-000001-95');
  pricing.acceptPricing(token,acceptInput(orderId));
  const accepted=pricing.getPricing(token,{orderId}).acceptance;
  act({action:'split',lotId:queue(intake.order.number!)[0]!.id,commandId:id(),expectedVersion:0,first:22,second:8});
  const [a,b]=board(orderId).lots;
  expect([a!.quantity,b!.quantity]).toEqual([22,8]);
  expect(new Set([root.tag,a!.tag,b!.tag]).size).toBe(3);
  expect(a!.shelf).toEqual(b!.shelf);expect(a!.shelf?.code).toBe('P-0002');
  expect(act({action:'pickup-scan',tag:root.tag})).toMatchObject({replacements:[a!.tag,b!.tag]});
  expect(()=>act({...place,expectedVersion:1,commandId:id()})).toThrow('RETIRED_TAG');
  const second=act({...shelf,name:'',commandId:id()}) as {code:string};
  const move={...place,tag:b!.tag,shelf:second.code,expectedVersion:1,commandId:id()};
  expect(act(move)).toEqual(act(move));expect(()=>act({...move,shelf:location.code,commandId:id()})).toThrow('CONFLICT');
  const issue={action:'pickup-issue' as const,commandId:id(),orderId,tag:a!.tag,expectedVersion:1,qualityVersion:0,verified:true as const,recipient:'TEST club'};
  expect(()=>act(issue)).toThrow('NOT_READY');
  approve(intake.order.number!,a!.tag);
  const confirmed={...issue,qualityVersion:board(orderId).lots[0]!.qualityVersion};
  expect(()=>act({...confirmed,quantity:30})).toThrow('INVALID_INPUT');
  expect(()=>act({...confirmed,verified:false})).toThrow('INVALID_INPUT');
  const saved=act(confirmed,receptionist.session.token);
  expect(saved).toMatchObject({code:'H-000001'});expect(act(confirmed,receptionist.session.token)).toEqual(saved);
  expect(()=>act({...confirmed,commandId:id()})).toThrow('ALREADY_ISSUED');
  expect(()=>act({...place,tag:a!.tag,commandId:id()})).toThrow('ALREADY_ISSUED');
  expect(board(orderId).lots).toMatchObject([{quantity:22,issued:{code:'H-000001'}},{quantity:8,issued:null,shelf:{code:second.code}}]);
  expect(orders.getOrder(token,{id:orderId}).processing).toMatchObject({production:'PartiallyHandedOver',handed:{pairs:22},pairs:30});
  expect(queue(intake.order.number!).map(l=>l.tag)).toEqual([b!.tag]);
  expect(pricing.getPricing(token,{orderId}).acceptance).toEqual(accepted);
 });

 it('assigns distinct shelf numbers to concurrent creations and enforces staff access before lookup',async()=>{
  const {act}=await desk();
  const {concurrentProcessing}=await import('../support/processing-race');
  const results=await concurrentProcessing(fixture.settings,runtimeInstanceId,time,['Werkbank','Annahme'].map(name=>({
   token,input:{action:'pickup-new-location' as const,commandId:id(),name},
  })));
  expect(results.map(r=>r.ok)).toEqual([true,true]);
  expect(act({action:'pickup-locations',query:'P-'})).toMatchObject([{code:'P-0001'},{code:'P-0002'}]);
  const admin=await employee('access-admin',['Admin']);
  for(const tag of ['T-000001-95','T-000999-11'])expect(()=>act({action:'pickup-scan',tag},admin.session.token)).toThrow('FORBIDDEN');
 },20000);

 it('two independent issuers commit one handover and release only the corresponding permanent asset',async()=>{
  const {act,board,approve}=await desk();
  const {concurrentProcessing}=await import('../support/processing-race');
  const other=await employee('second-desk',['Reception']);
  const visit=ready({quantities:[1,1]});const orderId=visit.order.id;
  pricing.acceptPricing(token,acceptInput(orderId));
  const [first,second]=board(orderId).lots;
  approve(visit.order.number!,first!.tag);
  const issue={action:'pickup-issue' as const,tag:first!.tag,orderId,qualityVersion:board(orderId).lots[0]!.qualityVersion,expectedVersion:first!.placementVersion,recipient:'TEST recipient',verified:true as const,commandId:id()};
  // A failed audit/receipt rolls the handover, its number and the release of the asset back together.
  const open=database.openAccessDatabase;
  vi.spyOn(database,'openAccessDatabase').mockImplementationOnce(settings=>{
   const c=open(settings);c.sqlite.exec("CREATE TEMP TRIGGER stop_receipt BEFORE INSERT ON main.pickup_commands BEGIN SELECT RAISE(ABORT,'TEST_RECEIPT_FAILURE'); END");return c;
  });
  expect(()=>act(issue)).toThrow('TEST_RECEIPT_FAILURE');
  expect(board(orderId).lots[0]!.issued).toBeNull();expect(count('active_asset_visits')).toBe(2);
  const results=await concurrentProcessing(fixture.settings,runtimeInstanceId,time,[{token,input:issue},{token:other.session.token,input:{...issue,commandId:id()}}]);
  expect(results.map(r=>r.ok).sort()).toEqual([false,true]);expect(results.find(r=>!r.ok)?.code).toBe('ALREADY_ISSUED');
  expect(board(orderId).lots[0]!.issued?.code).toBe('H-000001');
  expect(count('active_asset_visits')).toBe(1);
  expect(db(c=>c.prepare('SELECT asset_id FROM active_asset_visits').get())).toEqual({asset_id:visit.order.items[1]!.assetId});
  const next=orders.createDraft(token,{accountId:visit.order.customer.id,kind:'B2C',commandId:id()});
  orders.addItem(token,{id:next.orderId,expectedVersion:next.version,mode:'existing',assetId:visit.order.items[0]!.assetId!,identityConfirmed:true,quantity:1,unit:'pair',category:'footwear',description:'TEST return visit',conditionNote:'TEST current intake',commandId:id()});
  const review=orders.reviewOrder(token,{id:next.orderId});
  orders.registerOrder(token,{id:next.orderId,expectedVersion:review.versions.order,expectedCustomerVersion:review.versions.customer,reviewDigest:review.reviewDigest,intakeShelves:reviewedShelves(review,ensureTestShelf(fixture.settings,runtimeInstanceId,token,time)),commandId:id()});
  const nextLot=board(next.orderId).lots[0]!;
  expect(nextLot.asset).toBe(first!.asset);expect(nextLot.tag).not.toBe(first!.tag);
  expect(()=>act({action:'pickup-scan',orderId:next.orderId,tag:first!.tag})).toThrow('WRONG_ORDER');
  expect(()=>act({...issue,orderId:next.orderId,commandId:id()})).toThrow('WRONG_ORDER');
  approve(visit.order.number!,second!.tag);
  act({...issue,tag:second!.tag,qualityVersion:board(orderId).lots[1]!.qualityVersion,commandId:id()});
  expect(orders.getOrder(token,{id:orderId}).processing).toMatchObject({production:'HandedOver',handed:{pairs:2},quality:{ready:{pairs:0}}});
  expect(count('active_asset_visits')).toBe(1);
 },20000);
});

describe('09 visits and claims after a physical handover',()=>{
 async function issued(quantities=[1],kind:'B2C'|'B2B'='B2C'){
  const business=await desk(),intake=ready({kind,quantities});
  const order=intake.order,orderId=order.id;
  pricing.acceptPricing(token,acceptInput(orderId));
  const lot=business.board(orderId).lots[0]!;
  business.approve(order.number!,lot.tag);
  const {qualityVersion}=business.board(orderId).lots[0]!;
  business.act({action:'pickup-issue',orderId,tag:lot.tag,expectedVersion:lot.placementVersion,qualityVersion,recipient:'TEST Abholung',verified:true,commandId:id()});
  return {...business,order,orderId,tag:lot.tag};
 }

 it('registers exactly one new visit for the same physical AS and rolls back every subordinate change on failure',async()=>{
  const {act,order,orderId,tag,board}=await issued([1,1]);
  const other=await employee('return-desk',['Reception']);
  const snapshot=pricing.getPricing(token,{orderId}).acceptance;
  const selected=[{kind:'scratch',zone:'toe',side:'right'},{kind:'crack',zone:'sole',side:'both'}] as const;
  const visit={defects:selected,action:'aftercare-visit' as const,tag,orderId,commandId:id(),verified:true as const,latestTag:tag,condition:'TEST new condition',claim:null,shelf:'P-0001',defectZone:'heel' as const,defectSide:'left' as const};
  expect(()=>act({...visit,verified:false})).toThrow('INVALID_INPUT');
  expect(()=>act({...visit,shelf:undefined})).toThrow('INVALID_INPUT');
  expect(()=>act({...visit,shelf:'P-9999'})).toThrow('INVALID_SHELF');
  expect(()=>act({...visit,defectSide:'invalid'})).toThrow('INVALID_INPUT');
  expect(()=>act({...visit,defectSide:null})).toThrow('INVALID_INPUT');
  const actual=database.openAccessDatabase;
  vi.spyOn(database,'openAccessDatabase').mockImplementationOnce(settings=>{
   const c=actual(settings);c.sqlite.exec("CREATE TEMP TRIGGER stop_link BEFORE INSERT ON main.return_visits BEGIN SELECT RAISE(ABORT,'TEST_LINK_FAILURE'); END");return c;
  });
  expect(()=>act(visit)).toThrow('TEST_LINK_FAILURE');
  expect(count('orders')).toBe(1);expect(count('assets')).toBe(2);expect(count('active_asset_visits')).toBe(1);
  const race=await import('../support/processing-race');
  for (const bad of [[{zone:'toe',side:'left'}],[{...selected[0],kind:'unknown'}],[{...selected[0],side:'middle'}],
    [{...selected[0],zone:'tongue'}],Array(33).fill(selected[0])]) {
   expect(()=>act({...visit,defects:bad})).toThrow('INVALID_INPUT');
  }
  const parallel={...visit,commandId:id()};
  const results=await race.concurrentProcessing(fixture.settings,runtimeInstanceId,time,[{token,input:visit},{token:other.session.token,input:parallel}]);
  expect(results.map(r=>r.ok).sort()).toEqual([false,true]);
  expect(results.find(r=>!r.ok)?.code).toBe('ASSET_ACTIVE');
  const winningCommand=results[0]!.ok?visit:parallel;
  const winningToken=results[0]!.ok?token:other.session.token;
  expect(()=>act({...winningCommand,defects:[selected[1]]},winningToken)).toThrow('CONFLICT');
  expect(()=>act({...winningCommand,defectSide:'right'},winningToken)).toThrow('CONFLICT');
  expect(()=>act({...winningCommand,shelf:'P-0002'},winningToken)).toThrow('CONFLICT');
  const saved=act(winningCommand,winningToken) as import('../../src/pickup/pickup-contract').PickupReceipt;
  expect(count('orders')).toBe(2);expect(count('assets')).toBe(2);expect(count('active_asset_visits')).toBe(2);
  expect(saved.visit?.number).toBe('RS-2026-C-0002');expect(saved.visit?.tag).toBe('T-000003-89');
  const next=orders.getOrder(token,{id:saved.visit!.orderId});
  expect(next.items[0]).toMatchObject({mode:'existing',assetId:order.items[0]!.assetId,assetNumber:'AS-000001',conditionNote:'TEST new condition',dueDate:null});
  expect(next.items[0]!.defects).toEqual(selected);
  expect(next.items[0]).toMatchObject({defectZone:'heel',defectSide:'left'});
  expect(board(next.id).lots[0]).toMatchObject({shelf:{code:'P-0001'},placementVersion:1});
  expect(board(next.id).lots[0]!.origin).toEqual({orderId,number:order.number,tag,handover:'H-000001',claim:null});
  expect(act({action:'pickup-scan',tag})).toMatchObject({orderId,number:order.number});
  expect(pricing.getPricing(token,{orderId}).acceptance).toEqual(snapshot);
  expect(pricing.getPricing(token,{orderId:next.id}).acceptance).toBeNull();
 },25000);

 it('anchors a complaint and decision to the actual issued quantity, with independent replay, rights and history',async()=>{
  const {act,board,orderId,tag}=await issued([22,8],'B2B');
  const reception=await employee('reklamation-desk',['Reception']),worker=await employee('reklamation-worker',['ProcessingEmployee']);
  const other=board(orderId).lots[1]!;
  const claim={action:'aftercare-claim' as const,orderId,tag,commandId:id(),reason:'TEST Schutz ungleichmäßig',quantity:8,expectedCount:0};
  expect(()=>act({...claim,quantity:23})).toThrow('INVALID_INPUT');
  expect(()=>act({...claim,tag:other.tag})).toThrow('NOT_HANDED_OVER');
  expect(()=>act(claim,worker.session.token)).toThrow('FORBIDDEN');
  expect(()=>act({...claim,orderId:id()})).toThrow('WRONG_ORDER');
  expect(()=>act({...claim,reason:' '})).toThrow('INVALID_INPUT');
  const receipt=act(claim,reception.session.token);
  expect(receipt).toMatchObject({code:'RK-000001'});expect(act(claim,reception.session.token)).toEqual(receipt);
  expect(()=>act({...claim,commandId:id()})).toThrow('CONFLICT');
  expect(()=>act({...claim,reason:'different'},reception.session.token)).toThrow('CONFLICT');
  expect(()=>act({action:'aftercare-visit',tag,orderId,verified:true,latestTag:tag,condition:'',claim:null,commandId:id()})).toThrow('INVALID_INPUT');
  const close={action:'aftercare-close',orderId,tag,commandId:id(),claim:'RK-000001',outcome:'TEST Kunden informiert'};
  expect(()=>act(close,reception.session.token)).toThrow('FORBIDDEN');expect(act(close)).toEqual(act(close));
  expect(()=>act({...close,commandId:id()})).toThrow('CLAIM_CLOSED');
  expect(act({action:'aftercare-get',orderId,tag},reception.session.token)).toMatchObject({asset:null,claimCount:1,
   claims:[{code:'RK-000001',quantity:8,resolution:{outcome:close.outcome}}]});
  expect(board(orderId).lots).toMatchObject([{quantity:22,issued:{code:'H-000001'}},{quantity:8,issued:null}]);
  const {readQualityReport,readQualitySource}=await import('../../src/server/service-quality/service-quality');
  db(c=>{
    const report=readQualityReport(c,{action:'summary'});
    expect(report.claimCount).toBe(1);
    expect(report.claims).toMatchObject([{id:'RK-000001',orderId,tag,reason:claim.reason,outcome:close.outcome}]);
    expect(report.claims[0]).not.toHaveProperty('serviceId');
    expect(report.reviewCount).toBe(0);
    expect(readQualitySource(c,{action:'source',orderId,id:'RK-000001'})).toEqual({kind:'claim',record:report.claims[0]});
    expect(()=>readQualitySource(c,{action:'source',orderId:id(),id:'RK-000001'})).toThrow('NOT_AVAILABLE');
  });
 });

 it('keeps the claim, its remedial visit and both tag lookups after restoring the backup under a fresh session',async()=>{
  const {act,orderId,tag,board}=await issued();
  const claim={action:'aftercare-claim',orderId,tag,commandId:id(),reason:'TEST Naht',quantity:1,expectedCount:0};
  act(claim);
  const visit={action:'aftercare-visit',orderId,tag,commandId:id(),latestTag:tag,claim:'RK-000001',verified:true,condition:'TEST Ferse',shelf:'P-0001',defectZone:'heel',defectSide:'both'};
  const saved=act(visit) as import('../../src/pickup/pickup-contract').PickupReceipt;
  expect(act(visit)).toEqual(saved);
  const expected=act({action:'aftercare-get',tag,orderId});
  const {execFileSync}=await import('node:child_process');
  const restoredRoot=execFileSync(process.execPath,['--conditions=react-server','--import','tsx','tests/support/restore-atelier-backup.ts'],{
   encoding:'utf8',env:{...process.env,RS_DATA_ROOT:fixture.root}}).trim();
  const {getDataSettings}=await import('../../src/server/config/data-settings');
  const restored=getDataSettings(process.cwd(),{RS_DATA_ROOT:restoredRoot});
  const runtime='09-restored-'+id(),access=createStaffAccess(restored,{runtimeInstanceId:runtime,now:()=>time});
  expect(access.getSession(token)).toBeNull();
  const session=await access.login({login:'owner',password});
  const {processingAction}=await import('../../src/server/processing/responsibility');
  const replay=(body:Record<string,unknown>)=>processingAction(restored,runtime,session.token,body,time);
  expect(replay(visit)).toEqual(saved);
  expect(replay({action:'aftercare-get',orderId,tag})).toEqual(expected);
  expect(replay({action:'pickup-scan',tag:saved.visit!.tag})).toEqual(board(saved.visit!.orderId));
  expect(replay({action:'pickup-scan',tag})).toEqual(board(orderId));
 },20000);
});

it('10.2 rechecks saved treatment intervals at decision time and refuses a proposed end that would exclude handwork',async()=>{
 const {processingAction}=await import('../../src/server/processing/responsibility');
 const {readProcessingQueue}=await import('../../src/server/processing/queue');
 const {correctionAction}=await import('../../src/server/shifts/corrections');
 const worker=await employee('work-time-edits',['ProcessingEmployee']);
 const {order}=ready();pricing.acceptPricing(token,acceptInput(order.id));
 const lot=readProcessingQueue(fixture.settings,runtimeInstanceId,token,{},time).lots[0]!;
 const origin=time,minute=60000,session=worker.session.token;
 const clock=(action:string,expectedVersion:number)=>shiftAction(fixture.settings,runtimeInstanceId,session,{action,expectedVersion,commandId:id()},time);
 const work=(action:string,expectedVersion:number)=>processingAction(fixture.settings,runtimeInstanceId,session,
   {action,expectedVersion,lotId:lot.id,assignmentVersion:1,lineId:lot.services[0]!.lineId,commandId:id()},time);
 const fix=(t:string,body:Record<string,unknown>)=>correctionAction(fixture.settings,runtimeInstanceId,t,body,time);
 clock('start',0);processingAction(fixture.settings,runtimeInstanceId,session,{action:'claim',expectedVersion:0,lotId:lot.id,commandId:id()},time);
 time+=2*minute;
 const target={first:1,last:1,revision:0,date:'2026-11-05',at:origin+minute};
 const request=fix(session,{action:'submit',target,reason:'TEST proposed departure',commandId:id()}) as {id:number};
 time+=minute;work('start',0);
 const decision={action:'approve',id:request.id,note:'',confirmSelf:false,commandId:id()};
 expect(()=>fix(token,decision)).toThrow(/ACTIVE_SERVICE|SERVICE_OVERLAP/);
 time+=2*minute;work('finish',1);
 expect(()=>fix(token,decision)).toThrow('SERVICE_OVERLAP');
 expect(db(c=>c.prepare('SELECT count(*) n FROM shift_correction_decisions').get())).toEqual({n:0});
 fix(token,{...decision,action:'reject',note:'TEST time excludes service',commandId:id()});
 clock('break',1);time+=2*minute;clock('end',2);time+=minute;
 const accepted=fix(session,{action:'submit',target:{...target,last:3,at:origin+6*minute},reason:'TEST left during break',commandId:id()}) as {id:number};
 fix(token,{...decision,id:accepted.id,commandId:id()});
 const final=shiftAction(fixture.settings,runtimeInstanceId,session,{action:'view'},time) as unknown as {workMs:number;breakMs:number};
 expect(final).toMatchObject({workMs:5*minute,breakMs:minute});
 expect(db(c=>c.prepare('SELECT sum(credit_ms) total FROM treatment_events').get())).toEqual({total:2*minute});
});

it('forty minutes of equipment occupancy, ten minutes working on eight pairs and thirty minutes on break',async()=>{
  const {processingAction}=await import('../../src/server/processing/responsibility');
  const {readProcessingQueue}=await import('../../src/server/processing/queue');
  const worker=(await employee('dryer-user',['ProcessingEmployee'])).session.token;
  const order=ready({kind:'B2B',quantities:[30]}).order;
  pricing.acceptPricing(token,acceptInput(order.id));startShift(worker);
  const base=time,minute=60000;
  const at=(minutes:number)=>{
    while(time<base+minutes*minute){
      time=Math.min(time+5*minute,base+minutes*minute);
      for(const t of [worker,token])expect(auth.getSession(t,{touch:true})).not.toBeNull();
    }
  };
  const act=(actor:string,input:Record<string,unknown>)=>processingAction(fixture.settings,runtimeInstanceId,actor,input,time);
  const queue=()=>readProcessingQueue(fixture.settings,runtimeInstanceId,worker,{},time);
  const clock=(action:string,expectedVersion:number)=>shiftAction(fixture.settings,runtimeInstanceId,worker,{action,expectedVersion,commandId:id()},time);
  const place=id(),narrow=id();
  for(const [name,commandId,capacity] of [['TEST dryer',place,22],['TEST small',narrow,8]] as const)
    act(token,{action:'dry-place-create',name,commandId,capacity});
  act(token,{action:'split',lotId:queue().lots[0]!.id,expectedVersion:0,first:22,second:8,commandId:id()});
  const [large,small]=queue().lots;
  for(const lot of [large!,small!])act(worker,{action:'claim',lotId:lot.id,expectedVersion:0,commandId:id()});
  const put={action:'dry-start',commandId:id(),lotId:large!.id,placeId:place,assignmentVersion:1,expectedVersion:0};
  expect(()=>act(worker,{...put,placeId:narrow})).toThrow('INVALID_TARGET');
  expect(act(worker,put)).toEqual(act(worker,put));
  const work={lotId:small!.id,lineId:small!.services[0]!.lineId,assignmentVersion:1};
  act(worker,{...work,action:'start',expectedVersion:0,commandId:id()});at(10);
  act(worker,{...work,action:'finish',expectedVersion:1,commandId:id()});clock('break',1);
  at(40);
  expect(queue().dryingPlaces?.find(p=>p.id===place)?.busy).toBe(true);
  clock('resume',2);
  act(worker,{...put,action:'dry-end',commandId:id(),expectedVersion:1});
  const end=queue().lots.find(l=>l.id===large!.id)!.drying!;
  expect(end.ended!-end.started).toBe(40*minute);
  clock('end',3);
  expect(shiftAction(fixture.settings,runtimeInstanceId,worker,{action:'view'},time)).toMatchObject({
    workMs:10*minute,breakMs:30*minute,day:{orderMs:10*minute,general:[]}
  });
});

it('F35–F36 keeps each QC return separate and restates only corrected net revenue in the week of final handover', async () => {
  const {readServiceMargins} = await import('../../src/server/costing/service-margins');
  const {readServiceReturns} = await import('../../src/server/costing/service-returns');
  const {act, board, queue} = await desk();
  const coat = service({nameDe:'Schutz',nameRu:'Защита'}), clean = service();
  const intake = registered().order;
  start(intake);
  for (const [svc, amount] of [[coat,'20'],[clean,'30']] as const) {
    line(intake.id,svc.serviceId,price(svc.serviceId,'B2C','pair',amount,'NET').entityId);
  }
  pricing.acceptPricing(token,acceptInput(intake.id));
  const accepted = pricing.getPricing(token,{orderId:intake.id}).acceptance!;
  const priced = accepted.snapshot.lines;
  const coatLine = priced.find(l=>l.serviceId===coat.serviceId)!.id;
  const actor = db(c=>c.prepare("SELECT id FROM employee_accounts WHERE login='owner'").pluck().get()) as string;
  const materialId=id();
  act({action:'cost-rate',workerId:actor,cents:3600,expectedVersion:0,commandId:id()});
  act({action:'material-create',productCode:null,name:'TEST polish',bottleMl:500,commandId:materialId});
  act({action:'material-receive',materialId,bottles:1,cents:1000,expectedVersion:0,commandId:id()});
  const current=()=>queue(intake.number!)[0]!;
  const lotId=current().id;
  const perform=(action:string,details:Record<string,unknown>)=>act({action,lotId,assignmentVersion:1,commandId:id(),...details});
  act({action:'claim',lotId,expectedVersion:0,commandId:id()});
  function work(lineId:string,version:number,ms:number) {
    perform('start',{lineId,expectedVersion:version});
    time+=ms;
    perform('finish',{lineId,expectedVersion:version+1});
  }
  function quality(action:string,detail?:object) {
    const q=current().quality;
    perform(action,{scopeKey:q.scopeKey,expectedVersion:q.version,...(detail?{detail}:{})});
  }
  for (const l of priced) work(l.id,0,60_000);
  for (const [index,reason] of ['heel','toe'].entries()) {
    quality('qc-submit');
    quality('qc-return',{lines:[coatLine],selfReason:'test',reason,instruction:'Redo protection'});
    perform('material-use',{materialId,expectedVersion:index+1,lineId:coatLine,qualityVersion:current().quality.version,amount:100*(index+1)});
    work(coatLine,2*(index+1),60_000*(index+1));
  }
  quality('qc-submit');
  quality('qc-pass',{selfReason:'test'});
  // A service checked three times is still one checked lot/service. Only the two actual
  // returns count as events, and the clean line on the same QC sheets was never returned.
  const {readQualityReport,readQualitySource}=await import('../../src/server/service-quality/service-quality');
  db(c=>{
    const report=readQualityReport(c,{action:'summary'});
    expect(report.services.map(s=>[s.serviceId,s.checked,s.returned,s.events])).toEqual([
      [coat.serviceId,1,1,2],[clean.serviceId,1,0,0],
    ]);
    const sources=report.services[0]!.returns;
    expect(sources.map(s=>s.reason)).toEqual(['toe','heel']);
    for (const record of sources) {
      expect(readQualitySource(c,{action:'source',orderId:intake.id,id:record.id})).toEqual({kind:'return',record});
      expect(()=>readQualitySource(c,{action:'source',orderId:id(),id:record.id})).toThrow('NOT_AVAILABLE');
    }
    expect(report).toMatchObject({claims:[],claimCount:0,reviews:[],reviewCount:0,reviewGroups:[]});
  });
  const handover=board(intake.id).lots[0]!;
  const now=Date.parse('2026-11-16T09:00:00Z');
  const report=()=>db(c=>readServiceMargins(c,{action:'compare',week:'2026-11-02'},now));
  expect(report().current.orderCount).toBe(0);
  act({action:'pickup-issue',orderId:intake.id,tag:handover.tag,expectedVersion:handover.placementVersion,
    qualityVersion:handover.qualityVersion,recipient:'test',verified:true,commandId:id()});
  const first=report();
  expect(first.current).toMatchObject({orderCount:1,netCents:5000,initialCents:120,reworkLaborCents:180,reworkMaterialCents:6,marginCents:4694});
  expect(first.previous).toMatchObject({orderCount:0,rate:null,marginCents:null});
  const returns=db(c=>readServiceReturns(c,{action:'returns',orderId:intake.id,serviceId:coat.serviceId})).returns;
  expect(returns).toMatchObject([
    {reason:'toe',work:[{workMs:120000}],materials:[{hundredthsMl:200,nameRu:'TEST polish'}]},
    {reason:'heel',work:[{workMs:60000}],materials:[{hundredthsMl:100,nameRu:'TEST polish'}]},
  ]);
  expect(db(c=>readServiceReturns(c,{action:'returns',orderId:intake.id,serviceId:clean.serviceId})).returns).toEqual([]);
  // Two invoice versions on the already closed order; use only the current corrected amount for its service.
  db(c=>{
    const invoice=id();
    c.prepare('INSERT INTO reception_documents VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(
      invoice,intake.id,accepted.id,1,'TEST-IN','invoice','de',actor,time,'test',0,0,5950,'{}',Buffer.from('pdf'));
    const insert=c.prepare('INSERT INTO invoice_corrections VALUES(?,?,?,?,?,?,?,?,?,?,?,?)');
    let previous:string|null=null;
    for(const [index,net] of [1000,0].entries()){
      const revision=id(),lines=priced.map(l=>({id:l.id,netCents:l.id===coatLine?net:l.netCents}));
      insert.run(revision,invoice,index+1,previous,'TEST-RK-'+index,'de',actor,now,'TEST price','test',JSON.stringify({billing:{lines}}),Buffer.from('pdf'));
      previous=revision;
    }
  });
  const amended=report(), serviceRow=amended.services.find(row=>row.serviceId===coat.serviceId)!;
  expect(serviceRow.current).toMatchObject({orderCount:1,netCents:0,rate:null,marginCents:-246,reworkLaborCents:180,reworkMaterialCents:6});
  expect(amended.services.find(row=>row.serviceId===clean.serviceId)!.current).toEqual(first.services.find(row=>row.serviceId===clean.serviceId)!.current);
  expect(amended.current).toMatchObject({orderCount:1,netCents:3000,marginCents:2694,rate:2694/3000});
  expect(amended.services.flatMap(s=>s.orders)).toHaveLength(2);
  expect(db(c=>readServiceMargins(c,{action:'compare',week:'2026-11-02',channel:'club'},now)).services).toEqual([]);
  db(c=>{
    // Simulate a pre-F28 issued order using its real pickup ledger and an empty snapshot table on this connection only.
    c.exec('CREATE TEMP TABLE closed_order_costs AS SELECT * FROM main.closed_order_costs WHERE 0');
    const legacy=readServiceMargins(c,{action:'compare',week:'2026-11-02'},now);
    expect(legacy.current).toMatchObject({orderCount:1,incompleteOrders:1,netCents:3000,marginCents:null,rate:null});
    expect(legacy.services.every(s=>s.current.orderCount===1 && s.current.reworkLaborCents===null)).toBe(true);
  });
});

it('F35 compares completed Berlin weeks across DST and keeps two positions of the same service in one order', async () => {
  const {readServiceMargins}=await import('../../src/server/costing/service-margins');
  const {order}=ready({quantities:[1,1]});
  pricing.acceptPricing(token,acceptInput(order.id));
  const accepted=pricing.getPricing(token,{orderId:order.id}).acceptance!;
  const complete=Date.parse('2027-03-29T00:00:00+02:00'), after=Date.parse('2027-04-05T00:05:00+02:00');
  function facts(at:number) {
    const lines=accepted.snapshot.lines.map(l=>({lineId:l.id,rework:false,totalCents:200}));
    return JSON.stringify({closedAt:at,lines,unattributedVolume:0});
  }
  db(c=>{
    c.prepare('INSERT INTO closed_order_costs VALUES(?,?,?)').run(order.id,complete-1,facts(complete-1));
    const report=readServiceMargins(c,{action:'compare'},after);
    const net=accepted.snapshot.calculation.netCents;
    expect(report.previousWeek).toEqual({from:'2027-03-22',through:'2027-03-28'});
    expect(report.currentWeek).toEqual({from:'2027-03-29',through:'2027-04-04'});
    expect(report.previous).toMatchObject({orderCount:1,netCents:net,initialCents:400,marginCents:net-400});
    expect(report.services).toHaveLength(1);
    expect(report.services[0]!.orders).toHaveLength(1);
    expect(report.current.orderCount).toBe(0);
    expect(readServiceMargins(c,{action:'compare',previousWeek:'2027-03-15'},after).services).toEqual([]);
    for(const bad of [{week:'2027-04-05'},{week:'2027-03-28'},{previousWeek:'2027-03-29'},{week:null},{week:'2027-02-29'},{channel:'ALL'}]){
      expect(()=>readServiceMargins(c,{action:'compare',...bad},after)).toThrow('INVALID_INPUT');
    }
  });
});

it('F52 counts all feedback while limiting excerpts and keeps order-wide observations separate from services', async () => {
  const {readQualityReport} = await import('../../src/server/service-quality/service-quality');
  const {order, service: original} = ready({quantities: [1, 1]});
  pricing.acceptPricing(token, acceptInput(order.id));
  pricing.reviseService(token, {serviceId:original.serviceId, expectedVersion:original.version, ...fields,
    nameDe:'TEST neuer Name', status:'active', commandId:id()});
  db(c => {
    const actor = c.prepare("SELECT id FROM employee_accounts WHERE login='owner'").pluck().get();
    const insert = c.prepare(`INSERT INTO customer_feedback
      (id, order_id, service_id, theme, sentiment, comment, recorded_at, recorded_by) VALUES(?,?,?,?,?,?,?,?)`);
    for (let index = 1; index <= 21; index++) {
      insert.run(id(), order.id, original.serviceId, 'result', 'positive', 'TEST ' + index, time + index, actor);
    }
    insert.run(id(), order.id, null, 'timing', 'negative', 'TEST Termin', time + 22, actor);
    const report = readQualityReport(c, {action:'summary'});
    expect(report).toMatchObject({services:[], claimCount:0, reviewCount:22, reviewGroups:[
      {theme:'result', sentiment:'positive', count:21}, {theme:'timing', sentiment:'negative', count:1},
    ]});
    expect(report.reviews).toHaveLength(21);
    expect(report.reviews[0]).toMatchObject({orderId:order.id, orderNumber:order.number, comment:'TEST Termin', serviceId:null, nameDe:null, nameRu:null});
    expect(report.reviews[1]).toMatchObject({serviceId:original.serviceId, nameDe:fields.nameDe, comment:'TEST 21'});
    expect(report.reviews.at(-1)?.comment).toBe('TEST 2');
  });
});

it('F59a refuses a new advance and still reads and closes an order that received one before 08.12.2026',async()=>{
  // Owner decision 08.12.2026: no advance. Old advance invoices stay as issued; only their remainder can be confirmed.
  vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(time);
  try{
    const {receptionDocuments}=await import('../../src/server/reception-documents/service');
    const call=(input:Record<string,unknown>)=>receptionDocuments(fixture.settings,runtimeInstanceId,token,input);
    await call({action:'save-issuer',version:0,name:'TEST Studio',address:'TEST Weg 1, 00000 Teststadt',iban:'',taxId:''});
    const {order}=ready();pricing.acceptPricing(token,acceptInput(order.id));
    const view=await call({action:'view',orderId:order.id}) as {grossCents:number;history:unknown[]};
    expect(view.history).toEqual([]);
    const base={action:'issue',orderId:order.id,commandId:id(),version:0,locale:'de',reference:''};
    await expect(call({...base,choice:'advance',amount:500,source:'bank',confirmed:true})).rejects.toThrow('INVALID_INPUT');
    // An advance invoice issued before the decision, exactly as the old version stored it.
    const legacy=id(),accepted=db(c=>c.prepare<[string],{id:string}>('SELECT id FROM commercial_acceptances WHERE order_id=?').get(order.id)!.id);
    const snapshot={id:legacy,number:'RE-TEST-LEGACY',kind:'invoice',locale:'de',issuedAt:time,employee:'TEST',amountCents:500,paidCents:500,
      dueCents:view.grossCents-500,source:'bank',reference:'TEST-advance',version:1,orderNumber:order.number??"RS-TEST",payer:'TEST',customerNumber:'K-TEST',
      address:[],issuer:{name:'TEST Studio',address:'TEST',iban:'',taxId:'',version:1},invoiceNumber:null,lines:[],netCents:0,grossCents:view.grossCents,taxes:[]};
    db(c=>c.prepare('INSERT INTO reception_documents VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(legacy,order.id,accepted,1,'RE-TEST-LEGACY','invoice','de',
      db(d=>d.prepare<[],{id:string}>("SELECT id FROM employee_accounts LIMIT 1").get()!.id),time,'legacy',500,500,view.grossCents-500,JSON.stringify(snapshot),Buffer.from('%PDF-legacy')));
    const before=await call({action:'view',orderId:order.id}) as {history:{number:string;paidCents:number;dueCents:number}[]};
    expect(before.history.map(d=>[d.number,d.paidCents,d.dueCents])).toEqual([['RE-TEST-LEGACY',500,view.grossCents-500]]);
    const close={...base,commandId:id(),version:1,choice:'paid',amount:view.grossCents-500,source:'till',confirmed:true};
    await expect(call({...close,commandId:id(),choice:'advance',amount:100})).rejects.toThrow('INVALID_INPUT');
    await expect(call({...close,commandId:id(),amount:view.grossCents})).rejects.toThrow('INVALID_INPUT');
    await call(close);
    const after=await call({action:'view',orderId:order.id}) as {history:{kind:string;paidCents:number;dueCents:number;invoiceNumber?:string}[]};
    expect(after.history.map(d=>[d.kind,d.paidCents,d.dueCents])).toEqual([['confirmation',view.grossCents,0],['invoice',500,view.grossCents-500]]);
    const {downloadReceptionDocument}=await import('../../src/server/reception-documents/service');
    expect(downloadReceptionDocument(fixture.settings,runtimeInstanceId,token,{orderId:order.id,id:legacy}).pdf.toString()).toBe('%PDF-legacy');
  }finally{vi.useRealTimers();}
});
