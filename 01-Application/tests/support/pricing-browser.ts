import { reviewedShelves } from './intake-shelves';
import {expect,type Page,type APIResponse} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import type {CustomerMutationResult} from '../../src/customer-workspace/customer-contract';
import type {OrderDetail,OrderMutationResult,OrderReview} from '../../src/order-workspace/order-contract';
import type {OrderPricing,PricingMutationResult,PricingReview} from '../../src/service-pricing/pricing-contract';
import {accessOrigin,sessionState} from './access-browser';
export const unique=()=>randomUUID().slice(0,8).toUpperCase();
export async function post(page:Page,scope:string,operation:string,input:Record<string,unknown>={},origin=accessOrigin){const state=await sessionState(page.request,origin);return page.request.post(`${origin}/api/${scope}/${operation}`,{headers:{Origin:origin,'X-CSRF-Token':state.session?.csrfToken??state.loginCsrfToken},data:input});}
export const command=(page:Page,operation:string,input:Record<string,unknown>={})=>post(page,'service-pricing',operation,input);
export async function data<T>(response:APIResponse,status=200):Promise<T>{expect(response.status(),await response.text()).toBe(status);const body=await response.json();expect(body.ok).toBe(true);return body.data as T;}
export const serviceFields=(name=`TEST Service ${unique()}`)=>({nameDe:name,nameRu:`TEST Услуга ${unique()}`,descriptionDe:'TEST care includes drying, one charge',descriptionRu:'TEST уход с включенной сушкой, одно начисление',direction:'cleaning',units:['pair','piece'],categories:[],status:'active'});
export async function service(page:Page,names:Partial<Pick<ReturnType<typeof serviceFields>,'nameDe'|'nameRu'|'descriptionRu'>>={}){const fields={...serviceFields(),...names},receipt=await data<PricingMutationResult>(await command(page,'create-service',{commandId:randomUUID(),code:'TEST_'+unique(),...fields}),201);return{receipt,fields};}
export async function tax(page:Page,rate='19'){const code='TEST_TAX_'+unique(),receipt=await data<PricingMutationResult>(await command(page,'save-tax-configuration',{commandId:randomUUID(),code,expectedVersion:0,label:'TEST calculation only',mode:'vat',rate,reason:'TEST synthetic configuration, no business tax assertion',active:true}));return{receipt,code};}
export async function price(page:Page,serviceId:string,taxConfigurationId:string,extra:Record<string,unknown>={}){return data<PricingMutationResult>(await command(page,'publish-price',{commandId:randomUUID(),serviceId,expectedVersion:0,kind:'B2C',unit:'pair',amount:'19,99',basis:'GROSS',taxConfigurationId,sourceNote:'TEST synthetic offer',active:true,...extra}));}
export async function registered(page:Page,kind:'B2C'|'B2B'='B2C',composition:Record<string,unknown>[]=[{},{}]){
 const c=await data<CustomerMutationResult>(await post(page,'customer-workspace',kind==='B2C'?'create-private':'create-organization',{commandId:randomUUID(),displayName:'TEST Pricing Customer '+unique()}),201);
 let order=await data<OrderMutationResult>(await post(page,'order-workspace','create-draft',{commandId:randomUUID(),accountId:c.accountId,kind}),201);
 for(const fields of composition)order=await data<OrderMutationResult>(await post(page,'order-workspace','add-item',{commandId:randomUUID(),id:order.orderId,expectedVersion:order.version,mode:'new',unit:'pair',quantity:1,category:'TEST footwear',description:'TEST commercial scope',conditionNote:'TEST intake inspection',dueDate:'2027-01-08',...fields}));
 const review=await data<OrderReview>(await post(page,'order-workspace','review-order',{id:order.orderId}));const registerInput={commandId:randomUUID(),id:order.orderId,expectedVersion:review.versions.order,expectedCustomerVersion:review.versions.customer,reviewDigest:review.reviewDigest,intakeShelves:reviewedShelves(review)};
 const registration=await data<OrderMutationResult>(await post(page,'order-workspace','register-order',registerInput));const intake=await data<OrderDetail>(await post(page,'order-workspace','get-order',{id:order.orderId}));return{c,intake,registration,registerInput};
}
export const get=(page:Page,orderId:string)=>command(page,'get-pricing',{orderId}).then(r=>data<OrderPricing>(r));
export async function createDraft(page:Page,order:OrderDetail){return data<PricingMutationResult>(await command(page,'create-commercial-draft',{commandId:randomUUID(),orderId:order.id,expectedOrderVersion:order.version}),201);}
export async function add(page:Page,orderId:string,version:number,orderItemId:string,serviceId:string,priceVersionId?:string|null){return data<PricingMutationResult>(await command(page,'add-line',{commandId:randomUUID(),orderId,expectedVersion:version,orderItemId,serviceId,priceVersionId:priceVersionId??null}));}
export async function acceptInput(page:Page,orderId:string){const review=await data<PricingReview>(await command(page,'review-pricing',{orderId}));return{commandId:randomUUID(),orderId,expectedVersion:review.draftVersion,expectedOrderVersion:review.orderVersion,reviewDigest:review.reviewDigest,agreementMethod:'phone',agreementParty:'TEST external customer representative',agreementBasis:'TEST conversation recorded by employee; no signature',agreementConfirmed:true};}


export async function agree(page: Page, order: OrderDetail, service: string, version: string) {
  let draft = await createDraft(page,order);
  for (const item of order.items) draft = await add(page,order.id,draft.version,item.id,service,version);
  await data(await command(page,'accept-pricing',await acceptInput(page,order.id)));
}
