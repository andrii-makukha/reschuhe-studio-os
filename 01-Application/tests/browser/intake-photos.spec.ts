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
    await page.getByTestId('shoe-manual').locator('summary').click();await page.getByTestId('order-field-category').fill('TEST');
    await page.getByTestId('order-field-description').fill(pair);
    await page.getByTestId('visit-note').locator('summary').click();await page.getByTestId('order-field-conditionNote').fill('TEST inspection');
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
    await expect(form.getByRole('radio',{name:m.ppBefore,exact:true})).toBeChecked();
    await expect(form.getByRole('button',{name:m.ppCapture,exact:true})).toBeEnabled();
    if(index===0){
      const capture=form.getByRole('button',{name:m.ppCapture,exact:true});
      const usb=form.getByRole('button',{name:m.ppDeviceImport,exact:true});
      const file=form.getByLabel(m.ppChoose,{exact:true});
      const size=page.viewportSize()!;
      for(const width of [1440,390]){
        await page.setViewportSize({width,height:900});
        await form.scrollIntoViewIfNeeded();
        const [cameraBox,usbBox,fileBox,hintBox]=await Promise.all([
          capture.boundingBox(),usb.boundingBox(),file.boundingBox(),form.getByText(m.ppCaptureHint,{exact:true}).boundingBox()
        ]);
        expect(usbBox!.y-cameraBox!.y-cameraBox!.height).toBeGreaterThanOrEqual(15);
        expect(fileBox!.y-usbBox!.y-usbBox!.height).toBeGreaterThanOrEqual(15);
        expect(Math.abs(cameraBox!.x-usbBox!.x)).toBeLessThan(1);
        expect(Math.abs(cameraBox!.width-usbBox!.width)).toBeLessThan(1);
        expect(cameraBox!.height).toBeGreaterThanOrEqual(44);
        if(width===390){
          expect(hintBox!.y-cameraBox!.y-cameraBox!.height).toBeGreaterThanOrEqual(7);
          expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
        }else{
          expect(hintBox!.x-cameraBox!.x-cameraBox!.width).toBeGreaterThanOrEqual(15);
        }
        await form.screenshot({path:info.outputPath('photo-actions-'+width+'.png'),animations:'disabled'});
      }
      await page.setViewportSize(size);
      // Exercise the action wiring without opening a device picker on the test operator's Mac.
      for(const [button,endpoint] of [[capture,'capture'],[usb,'device']] as const){
        const url='**/api/passport/'+endpoint;
        await page.route(url,route=>route.fulfill({status:409,json:{error:'DEVICE_CANCELLED'}}));
        const sent=page.waitForRequest(request=>request.url().endsWith('/api/passport/'+endpoint));
        await button.click();await sent;await expect(button).toBeEnabled();
        await page.unroute(url);
      }
    }
    await form.getByLabel(m.ppCaption,{exact:true}).fill(pair);
    await form.getByLabel(m.ppChoose,{exact:true}).setInputFiles('tests/fixtures/passport/'+(index?'second':'first')+'-before.jpg');
    await form.getByRole('button',{name:m.ppSave,exact:true}).click();
    await expect(item.getByRole('img',{name:pair,exact:true})).toBeVisible();
    await expect(item.getByRole('img',{name:pairs[1-index]!,exact:true})).toHaveCount(0);
    if(index===0){
      await item.getByRole('button',{name:m.ppAddAfter,exact:true}).click();
      await expect(form.getByRole('radio',{name:m.ppAfter,exact:true})).toBeChecked();
      await form.getByRole('radio',{name:m.ppBefore,exact:true}).check();
      await form.getByRole('radio',{name:m.ppAfter,exact:true}).check();
      await form.getByLabel(m.ppCaption,{exact:true}).fill('TEST after');
      await form.getByLabel(m.ppChoose,{exact:true}).setInputFiles('tests/fixtures/passport/first-after.jpg');
      await form.getByRole('button',{name:m.ppSave,exact:true}).click();
      await expect(item.locator('[data-phase="after"]').getByRole('img',{name:'TEST after'})).toBeVisible();
      await expect(item.locator('[data-phase="before"]').getByRole('img',{name:pair,exact:true})).toBeVisible();
    }
  }
  for(const [index,pair] of pairs.entries()){
    await composition.getByTestId('asset-number').nth(index).click();
    await page.getByRole('button',{name:m.ppOpen,exact:true}).click();
    const gallery=page.getByTestId('visit-gallery');
    await expect(gallery.locator('figure')).toHaveCount(index===0?2:1);
    if(index===0)await expect(gallery.locator('[data-phase="after"] img')).toHaveJSProperty('naturalWidth',480);
    await expect(gallery.getByRole('img',{name:pair,exact:true})).toHaveJSProperty('naturalWidth',480);
    await page.goto('/orders/'+draft.orderId);
  }
});
