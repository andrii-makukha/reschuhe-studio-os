import {expect,type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {accessOrigin,sessionState} from './access-browser';
import {data,post,registered} from './pricing-browser';
export async function documentApi(page:Page,body:object,pdf=false,origin=accessOrigin) {
  const session=(await sessionState(page.request,origin)).session!;
  return page.request.post(origin+'/api/reception-documents'+(pdf?'/pdf':''),{headers:{Origin:origin,'X-CSRF-Token':session.csrfToken},data:body});
}
export async function acceptedDocumentOrder(page:Page,withAddress=false) {
  const {intake,c}=await registered(page,'B2C',[{category:'Sneaker',size:'42'}]);
  if(withAddress)await data(await post(page,'customer-workspace','update-private',{commandId:randomUUID(),id:c.accountId,expectedVersion:c.version,
    address:{street:'Musterweg',houseNumber:'2',postalCode:'83022',city:'Rosenheim',countryCode:'DE'}}));
  await acceptDeskPrices(page,intake.id);
  await page.getByRole('link',{name:'Документ клиенту ↓'}).click();
  return intake;
}
export async function acceptDeskPrices(page:Page,orderId:string){
  await page.goto('/orders/'+orderId);await page.getByTestId('pricing-create-draft').click();
  const rates=page.getByRole('region',{name:'Подбор услуг'});
  const selected=[/M · Низкая обувь/,/Защитная пропитка/];
  for(const label of selected)await rates.getByRole('checkbox',{name:label}).check();
  await rates.getByRole('button',{name:/Добавить выбранные услуги/}).click();
  for(const label of selected)await expect(rates.locator('label').filter({hasText:label})).toContainText('В заказе');
  await expect(page.getByTestId('pricing-line')).toHaveCount(2);
  await expect(page.getByTestId('pricing-review')).toBeEnabled();
  const reviewed=page.waitForResponse(response=>response.url().endsWith('/api/service-pricing/review-pricing'),{timeout:10000});
  await page.getByTestId('pricing-review').click();
  expect((await reviewed).status()).toBe(200);
  const review=page.getByTestId('pricing-review-panel');
  await review.getByRole('button',{name:'Клиент из заказа · согласование на стойке'}).click();
  await review.getByTestId('pricing-agreement-confirmed').check();await review.getByTestId('pricing-accept').click();
  await expect(page.getByTestId('pricing-accepted')).toContainText(/26,98/);
}
