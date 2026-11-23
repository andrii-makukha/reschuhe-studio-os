import { expect,test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { german as de } from '../../src/localization/dictionaries/german';
import { russian as ru } from '../../src/localization/dictionaries/russian';
import type { CustomerMutationResult } from '../../src/customer-workspace/customer-contract';
import type { OrderMutationResult } from '../../src/order-workspace/order-contract';
import { accessOrigin,signIn } from '../support/access-browser';
import { command,data,post } from '../support/pricing-browser';

test('reception registers two pairs with an empty catalog and photographs each from the order',async({page,browser},info)=>{
  await signIn(page,'reception',{navigate:false});
  const manager=await browser.newPage({baseURL:accessOrigin});
  try{
    await signIn(manager,'management',{navigate:false});
    const catalog=await data<{items:unknown[]}>(await command(manager,'search-services',{status:'all'}));
    expect(catalog.items).toEqual([]);
  }finally{await manager.close();}
  const customer=await data<CustomerMutationResult>(await post(page,'customer-workspace','create-private',{
    commandId:randomUUID(),displayName:'TEST two pairs'
  }),201);
  const draft=await data<OrderMutationResult>(await post(page,'order-workspace','create-draft',{
    commandId:randomUUID(),accountId:customer.accountId,kind:'B2C'
  }),201);
  await page.goto('/orders/'+draft.orderId);
  const m=info.project.name==='webkit'?ru:de;
  if(m===ru)await page.getByRole('button',{name:de.russianLanguage,exact:true}).click();
  const pairs=['TEST Sneakers','TEST Boots'];
  for(const pair of pairs){
    await page.getByTestId('order-item-add').click();
    await page.getByTestId('order-field-category').fill('TEST');
    await page.getByTestId('order-field-description').fill(pair);
    await page.getByTestId('order-field-conditionNote').fill('TEST inspection');
    await page.getByTestId('order-item-save').click();
    await expect(page.getByTestId('order-composition')).toContainText(pair);
  }
  await page.getByTestId('order-review').click();
  for(const position of [1,2])await page.getByTestId('intake-shelf-'+position).fill('P-0001');
  await page.getByTestId('order-register').click();
  const composition=page.getByTestId('order-composition');
  await expect(composition.getByTestId('asset-number')).toHaveCount(2);
  for(const [index,pair] of pairs.entries()){
    const item=composition.getByTestId('order-item').filter({has:page.getByRole('heading',{name:pair,exact:true})});
    await item.getByRole('button',{name:m.ppAdd,exact:true}).click();
    const form=item.locator('form');
    await expect(form.getByLabel(m.ppStage,{exact:true})).toHaveValue('before');
    await expect(form.getByRole('button',{name:m.ppCapture,exact:true})).toBeEnabled();
    await form.getByLabel(m.ppCaption,{exact:true}).fill(pair);
    await form.getByLabel(m.ppChoose,{exact:true}).setInputFiles('tests/fixtures/passport/'+(index?'second':'first')+'-before.jpg');
    await form.getByRole('button',{name:m.ppSave,exact:true}).click();
    await expect(item.getByRole('img',{name:pair,exact:true})).toBeVisible();
    await expect(item.getByRole('img',{name:pairs[1-index]!,exact:true})).toHaveCount(0);
  }
  for(const [index,pair] of pairs.entries()){
    await composition.getByTestId('asset-number').nth(index).click();
    await page.getByRole('button',{name:m.ppOpen,exact:true}).click();
    const gallery=page.getByTestId('visit-gallery');
    await expect(gallery.locator('figure')).toHaveCount(1);
    await expect(gallery.getByRole('img',{name:pair,exact:true})).toHaveJSProperty('naturalWidth',480);
    await page.goto('/orders/'+draft.orderId);
  }
});
