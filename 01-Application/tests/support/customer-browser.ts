import { expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { CustomerMutationResult, CustomerAccount, CustomerPage, CustomerSummary } from '../../src/customer-workspace/customer-contract';
import { accessOrigin, sessionState } from './access-browser';
export async function customerCommand(page:Page,operation:string,input:object){
  const state=await sessionState(page.request);
  return page.request.post(`${accessOrigin}/api/customer-workspace/${operation}`,{headers:{Origin:accessOrigin,'X-CSRF-Token':state.session!.csrfToken},data:input});
}
export async function customerFixture(page:Page,kind:'B2C'|'B2B',displayName:string,fields:object={}){
  const response=await customerCommand(page,kind==='B2C'?'create-private':'create-organization',{commandId:randomUUID(),displayName,...fields});expect(response.status()).toBe(201);return(await response.json()).data as CustomerMutationResult;
}
export async function storedCustomer(page:Page,receipt:Pick<CustomerMutationResult,'kind'|'accountId'>){
  const response=await customerCommand(page,'get',{kind:receipt.kind,id:receipt.accountId});expect(response.status()).toBe(200);return(await response.json()).data as CustomerAccount;
}
export async function matchingCustomers(page:Page,kind:'B2C'|'B2B',query:string){
  const response=await customerCommand(page,'search',{kind,query,status:'all'});expect(response.status()).toBe(200);return(await response.json()).data as CustomerPage<CustomerSummary>;
}
