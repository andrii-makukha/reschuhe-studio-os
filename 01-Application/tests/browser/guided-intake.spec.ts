import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { russian as ru } from '../../src/localization/dictionaries/russian';
import { german as de } from '../../src/localization/dictionaries/german';
import type { OrderDetail } from '../../src/order-workspace/order-contract';
import { signIn } from '../support/access-browser';
import { act } from '../support/pickup-browser';
import { data, post } from '../support/pricing-browser';

async function existingCustomerOrder(page: Page, kind: 'B2C' | 'B2B') {
  const privateCustomer = kind === 'B2C';
  const customer = await data<{accountId: string}>(await post(page, 'customer-workspace', privateCustomer ? 'create-private' : 'create-organization',
    { commandId: randomUUID(), displayName: 'TEST Auswahl ' + randomUUID().slice(0, 8) }), 201);
  await page.goto('/' + (privateCustomer ? 'customers' : 'organizations') + '/' + customer.accountId);
  await page.getByTestId('order-create').click();
  await expect(page.getByTestId('order-record')).toBeVisible();
  return new URL(page.url()).pathname.split('/').at(-1)!;
}

test('register two different shoes and a club lot by selection without typing the intake', async ({page}, info) => {
  let manualTextEntries = 0;
  const saves: string[] = [];
  await page.exposeFunction('trackIntakeText', () => { manualTextEntries++; });
  await page.addInitScript(() => {
    document.addEventListener('input', event => {
      const field = event.target;
      if (field instanceof HTMLElement && field.closest('[data-testid="order-editor"]') &&
          field.matches('textarea, input[type=text], input:not([type])')) {
        const record: unknown = Reflect.get(window, 'trackIntakeText');
        if (typeof record !== 'function') throw new Error('Missing intake input observer');
        void record();
      }
    }, true);
  });
  page.on('request', request => {
    const operation = new URL(request.url()).pathname.split('/').at(-1);
    if (request.method() === 'POST' && operation && ['add-item','update-item','register-order'].includes(operation)) saves.push(operation);
  });
  await signIn(page, 'reception');
  await page.getByRole('button', { name: de.russianLanguage, exact: true }).click();
  const orderId = await existingCustomerOrder(page, 'B2C');
  await page.getByTestId('order-item-add').click();
  const editor = page.getByTestId('order-editor'), presets = editor.getByTestId('shoe-selection');
  await expect(editor.getByTestId('order-field-category')).toBeHidden();
  await presets.getByLabel('Вид обуви').selectOption('sneaker');
  await presets.getByLabel('Марка', {exact: true}).selectOption('Nike');
  await presets.getByLabel(ru.orderModel, {exact: true}).selectOption('Air Force 1');
  await presets.getByLabel('Размер обуви').selectOption('EU 42');
  await presets.locator('summary').filter({hasText: ru.orderMaterial}).click();
  await presets.getByLabel('Гладкая кожа', {exact:true}).check();
  await presets.getByLabel('Текстиль', {exact:true}).check();
  await presets.locator('summary').filter({hasText: ru.orderColor}).click();
  await presets.getByLabel('Белый', {exact:true}).check();
  await presets.getByLabel('Чёрный', {exact:true}).check();
  await editor.getByLabel('Лёгкое загрязнение').check();
  await editor.getByLabel('Сильное загрязнение').check();
  await expect(editor.getByLabel('Лёгкое загрязнение')).not.toBeChecked();
  await editor.getByLabel('Износ подошвы').check();
  await editor.getByTestId('defect-add').click();
  await editor.getByTestId('defect-kind').selectOption('scuff');
  await editor.getByTestId('defect-zone').selectOption('toe');
  await editor.getByTestId('defect-side').selectOption('right');
  await editor.getByRole('button',{name:'Через неделю'}).click();
  const due = await editor.getByTestId('order-field-dueDate').inputValue();
  expect(due).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  const description = 'Кроссовки · Nike · Air Force 1 · Белый / Чёрный · Гладкая кожа / Текстиль · EU 42';
  await expect(presets.locator('.shoe-preview')).toContainText(description);
  await page.getByRole('button',{name:ru.germanLanguage,exact:true}).click();
  await expect(presets.getByLabel('Glattleder', {exact:true})).toBeChecked();
  await expect(editor.getByLabel('Stark verschmutzt')).toBeChecked();
  await page.getByRole('button',{name:de.russianLanguage,exact:true}).click();
  await editor.screenshot({path:info.outputPath('shoe-card.png'),animations:'disabled'});
  await editor.getByTestId('order-item-save').click();
  await expect(editor).toHaveCount(0);
  await page.getByTestId('order-item-add').click();
  await expect(presets.getByLabel('Вид обуви')).toHaveValue('');
  await expect(editor.getByLabel('Износ подошвы')).not.toBeChecked();
  await page.setViewportSize({width:390,height:844});
  await expect(presets.getByLabel('Вид обуви')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await page.setViewportSize({width:1280,height:720});
  await presets.getByLabel('Вид обуви').selectOption('boots');
  await editor.getByLabel('Умеренное загрязнение').check();
  await editor.getByTestId('order-item-save').click();
  await page.getByTestId('order-review').click();
  for (const [i, number] of ['A-01', 'B-02'].entries()) {
    await page.getByLabel(ru.shelfZone).nth(i).selectOption(number[0]!);
    await page.getByLabel(ru.shelfNumber).nth(i).selectOption(number);
  }
  await page.getByTestId('order-register').click();
  await expect(page.getByTestId('asset-number')).toHaveCount(2);
  const order = await data<OrderDetail>(await post(page,'order-workspace','get-order',{id:orderId}));
  const [first,second] = order.items;
  expect(first).toMatchObject({category:'Кроссовки', description, material:'Гладкая кожа / Текстиль', color:'Белый / Чёрный',
    conditionNote:'Сильное загрязнение / Износ подошвы', dueDate:due, defects:[{kind:'scuff',zone:'toe',side:'right'}]});
  expect(second).toMatchObject({category:'Сапоги',description:'Сапоги',brand:null,material:null,color:null,
    conditionNote:'Умеренное загрязнение'});
  expect(second!.defects ?? []).toEqual([]);
  expect(first!.assetId).toBeTruthy();expect(second!.assetId).toBeTruthy();expect(first!.assetId).not.toBe(second!.assetId);
  await page.getByRole('button',{name:ru.germanLanguage,exact:true}).click();
  const clubId = await existingCustomerOrder(page, 'B2B');
  await page.getByTestId('order-item-add').click();
  await editor.getByTestId('order-item-mode').selectOption('group');
  await editor.getByRole('button',{name:'30',exact:true}).click();
  await presets.getByLabel('Schuhtyp').selectOption('football');
  await editor.getByLabel('Leicht verschmutzt').check();
  await editor.getByTestId('order-item-save').click();
  await page.getByTestId('order-review').click();
  await page.getByLabel(de.shelfZone).selectOption('B');
  await page.getByLabel(de.shelfNumber).selectOption('B-16');
  await page.getByTestId('order-register').click();
  await expect(page.getByTestId('order-number')).toHaveText(/^RS-/);
  const club = await data<OrderDetail>(await post(page,'order-workspace','get-order',{id:clubId}));
  expect(club.items[0]).toMatchObject({description:'Fußballschuhe',quantity:30,assetId:null,conditionNote:'Leicht verschmutzt'});
  expect(manualTextEntries).toBe(0);
  expect(saves).toEqual(['add-item','add-item','register-order','add-item','register-order']);
  await writeFile(info.outputPath('intake.json'), JSON.stringify({browser:info.project.name,individualItems:2,
    distinctAssets:true,separateConditions:true,clubPairs:30,shelves:['A-01','B-02','B-16'],manualTextEntries,saves}));
});

test('all eight preparation cards show the matching source and status in German and Russian', async ({page}, info) => {
  await signIn(page, 'processing');
  await page.goto('/inventory');
  const cards = page.locator('.inventory-tile');
  await expect(cards).toHaveCount(8);
  const statuses: Record<string,string> = {};
  for (const code of 'ABCDHIJK') {
    await cards.filter({has:page.getByText(code,{exact:true})}).click();
    const sheet = page.getByRole('dialog'), guide = sheet.locator('[data-preparation]');
    const status = 'AI'.includes(code) ? 'ready' : 'DH'.includes(code) ? 'aerosol' : 'unspecified';
    await expect(guide).toHaveAttribute('data-preparation', status);
    await expect(guide).toHaveAttribute('lang', 'de');
    const expected = status === 'ready' ? ['Gebrauchsfertig','Готово к применению'] : status === 'aerosol'
      ? ['Sprühdose direkt verwenden','Применять из баллона'] : ['Verdünnung auf der Karte nicht angegeben','Разведение в карточке не указано'];
    await expect(guide.locator('strong')).toHaveText(expected[0]!);
    await sheet.getByRole('button',{name:'Русский'}).click();
    await expect(guide.locator('strong')).toHaveText(expected[1]!);
    await expect(guide.getByRole('link')).toHaveAttribute('href','/inventory/images/'+code);
    expect((await page.request.get('/inventory/images/'+code)).headers()['content-type']).toBe('image/jpeg');
    if (code === 'B') {
      await expect(guide).toContainText('кислот');
      await sheet.screenshot({path:info.outputPath('preparation.png'),animations:'disabled'});
    }
    statuses[code]=status;
    await sheet.getByRole('button',{name:'Schließen'}).click();
  }
  await writeFile(info.outputPath('preparation.json'),JSON.stringify({browser:info.project.name,statuses,languages:['de','ru'],originals:8}));
});

test('finance shows unconfigured settings and a custom care product has no inherited instructions', async ({page}) => {
  await signIn(page,'management');
  await page.goto('/finance');
  await expect(page.getByTestId('rate-coverage')).toHaveText(/Stundensätze hinterlegt · 0 \/ [1-9]\d*/);
  await expect(page.getByTestId('overhead-coverage')).toHaveText('Noch offen');
  await data(await act(page,{action:'material-create',commandId:randomUUID(),name:'TEST neues Produkt',bottleMl:500,productCode:null}));
  await page.goto('/inventory');
  await page.locator('.inventory-tile').filter({hasText:'TEST neues Produkt'}).click();
  const guide=page.getByRole('dialog').locator('[data-preparation="noSource"]');
  await expect(guide).toContainText('Anleitung noch offen');
  await expect(guide.getByRole('link')).toHaveCount(0);
});
