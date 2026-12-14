import { test, expect, type Page, type Locator } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { accessFixture, loginUi, sessionState, signIn } from '../support/access-browser';
import { act } from '../support/pickup-browser';
import { command, data, registered } from '../support/pricing-browser';
import { german } from '../../src/localization/dictionaries/german';
import { russian as ru } from '../../src/localization/dictionaries/russian';

const button = (scope:Page|Locator,name:string)=>scope.getByRole('button',{name,exact:true});
const nav = (page:Page,name:string)=>page.getByRole('navigation').getByRole('link',{name,exact:true});

async function enter(page:Page,role:string) {
  const who=accessFixture(role);
  page.setDefaultTimeout(8500);
  await page.goto('/login');
  await loginUi(page,who.login,who.password);
  await page.getByTestId('app-shell').waitFor();
  await button(page,'Русский').click();
}

async function customer(page:Page,name:string) {
  await nav(page,ru.navCustomers).click();
  await page.getByRole('searchbox',{name:ru.searchLabel}).fill(name);
  await button(page,'Создать частного клиента').click();
  await expect(page.getByRole('textbox',{name:'Имя для отображения *'})).toHaveValue(name);
  await button(page,'Сохранить карточку').click();
  await button(page,'Новый заказ').click();
}

async function pair(page:Page,type:string,group=false) {
  await button(page,'Добавить позицию').click();
  const edit=page.getByTestId('order-editor');
  if(group) {
    await edit.getByLabel('Способ учёта').selectOption('group');
    await edit.getByRole('spinbutton').fill('4');
  }
  await edit.getByLabel('Вид обуви').selectOption(type);
  await edit.getByLabel('Умеренное загрязнение').check();
  await button(edit,'Через неделю').click();
  await button(edit,'Сохранить позицию').click();
  await expect(edit).toBeHidden();
}

async function register(page:Page,shelves:string[]) {
  await button(page,'Проверить сохранённый состав').click();
  for(const [index,shelf] of shelves.entries()) {
    const group=page.getByRole('group',{name:'Полка при приёмке · '+(index+1)});
    await group.getByLabel('Зона хранения').selectOption(shelf[0]!);
    await group.getByRole('combobox').nth(1).selectOption(shelf);
  }
  await button(page,'Зарегистрировать').click();
  await page.getByRole('link',{name:'Услуги и цена ↓'}).click();
  await page.getByTestId('pricing-create-draft').click();
}

async function photograph(page:Page,stage:'before'|'after') {
  const item=page.getByTestId('order-composition').getByTestId('order-item').first();
  await button(item,ru.ppAdd).click();
  const form=item.locator('form');
  await form.getByRole('radio',{name:stage==='before'?ru.ppBefore:ru.ppAfter,exact:true}).check();
  await form.getByLabel(ru.ppChoose,{exact:true}).setInputFiles('tests/fixtures/passport/first-'+stage+'.jpg');
  await button(form,ru.ppSave).click();
  await expect(item.locator('[data-phase="'+stage+'"] img')).toHaveJSProperty('naturalWidth',480);
}

async function choose(page:Page,index:number,names:RegExp[]) {
  const panel=page.getByRole('region',{name:'Подбор услуг'});
  await panel.getByLabel('Изделие в заказе').selectOption({index});
  for(const name of names) await panel.getByRole('checkbox',{name}).check();
  await panel.getByRole('button',{name:/Добавить выбранные услуги/}).click();
  for(const name of names) await expect(panel.locator('label').filter({hasText:name})).toContainText('В заказе');
}

async function agree(page:Page,money:RegExp) {
  await page.getByTestId('pricing-review').click();
  const review=page.getByTestId('pricing-review-panel');
  await expect(review).toContainText(money);
  await button(review,'Клиент из заказа · согласование на стойке').click();
  await expect(review.getByTestId('pricing-agreement-confirmed')).not.toBeChecked();
  await review.getByTestId('pricing-agreement-confirmed').check();
  await review.getByTestId('pricing-accept').click();
  await expect(page.getByTestId('pricing-accepted')).toContainText(money);
}

async function confirm(page:Page,scope:Locator,action:string) {
  await button(scope,action).click();
  await button(page.getByRole('dialog'),ru.qConfirm).click();
  await expect(page.getByRole('dialog')).toBeHidden();
}

test('a counter visit from customer search to both handovers, material ledger and a four-pair family quote',async({page,browser},info)=>{
  test.setTimeout(155000);
  const lead=await browser.newPage({baseURL:'http://127.0.0.1:4318'}), master=await browser.newPage({baseURL:'http://127.0.0.1:4318'});
  try {
    await enter(lead,'management');
    // Only the opening stock is a fixture. Management publishes the 19% price list on screen.
    const material=randomUUID();
    await data(await act(lead,{action:'material-create',commandId:material,productCode:'C',name:'ScarpaVapor C',bottleMl:500}));
    await data(await act(lead,{action:'material-receive',commandId:randomUUID(),materialId:material,bottles:1,cents:1250,expectedVersion:0}));
    await nav(lead,ru.navSettings).click();
    await nav(lead,ru.navSettings).waitFor();
    await lead.getByRole('link',{name:ru.pricingOpenCatalog+' →'}).click();
    const sheet=lead.locator('.studio-sheet');
    await sheet.locator('summary').click();
    await expect(sheet.getByLabel('Налоговый профиль прайса')).toHaveValue('approved');
    await button(sheet,'Опубликовать позиции прайса').click();
    await expect(lead.getByTestId('catalog-service-row').first()).toBeVisible();
    const start=Date.now();
    await enter(page,'reception');
    await customer(page,'Лина Пример');
    await pair(page,'sneaker');
    await pair(page,'boots');
    await register(page,['A-01','B-02']);
    const orderNumber=(await page.getByRole('heading',{level:1}).innerText()).trim();
    await photograph(page,'before');
    await choose(page,0,[/M · Низкая обувь/,/Защитная пропитка/]);
    await choose(page,1,[/L · Высокая обувь/]);
    const section=page.getByRole('region',{name:'Подбор услуг'});
    await section.scrollIntoViewIfNeeded();
    await section.screenshot({path:info.outputPath('services-at-counter.png'),animations:'disabled'});
    await agree(page,/56,97/);
    const intakeMs=Date.now()-start;
    const accepted=page.getByTestId('pricing-accepted');
    await expect(accepted.getByTestId('pricing-accepted-line')).toHaveCount(3);
    const pickup=page.getByTestId('pickup-desk');
    const assets=(await page.getByTestId('asset-number').allTextContents()).map(label=>label.match(/AS-\d+/u)![0]);
    const tags=await pickup.locator('.pu-identity strong').allTextContents();
    expect(new Set(assets).size).toBe(2);expect(new Set(tags).size).toBe(2);

    await enter(master,'processing');
    await nav(master,ru.navShifts).click();
    // During working hours the F74 shift bar offers the same button; the test uses the one on the shift clock.
    await button(master.getByTestId('shift-clock'),ru.shStart).click();
    // The F74 bar learns of the started shift at once, not at its next poll (fixed 14.12.2026).
    await expect(button(master,ru.shStart)).toHaveCount(0);
    await master.getByRole('navigation').locator('a[href="/processing"]').click();
    await lead.getByRole('navigation').locator('a[href="/processing"]').click();
    for(const [index,asset] of assets.entries()) {
      const lot=master.getByTestId('queue-lot').filter({has:master.getByRole('heading',{name:asset,exact:true})});
      await button(lot,ru.qClaim).click();
      await expect(button(lot,ru.qClaim)).toBeHidden();
      const services=lot.locator('.work-services>li');
      await expect(services).toHaveCount(index===0?2:1);
      for(const row of await services.all()) {
        await button(row,ru.workStart).click();
        await confirm(master,row,ru.workFinish);
        await expect(row).toContainText(ru.workFinished);
      }
      const form=lot.locator('.stock-use');
      await form.locator('summary').click();
      const service=form.getByLabel('Услуга',{exact:true});
      await service.selectOption({label:index===0?'M · Низкая обувь':'L · Высокая обувь'});
      await form.getByLabel('Общий расход на партию (мл)').fill('6');
      await button(form,'Списать материал').click();
      await expect(form).toContainText(index===0?'494 мл':'488 мл');
      await confirm(master,lot,ru.qcSubmit);
      await lead.reload();
      const check=lead.getByTestId('queue-lot').filter({has:lead.getByRole('heading',{name:asset,exact:true})});
      await confirm(lead,check,ru.qcPass);
    }
    await page.reload();
    await photograph(page,'after');
    await page.getByRole('link',{name:'Бирки и выдача ↓'}).click();
    const scan=pickup.getByLabel(ru.puScanLabel);
    for(const [index,tag] of tags.entries()) {
      await scan.fill(tag);await scan.press('Enter');
      const line=pickup.getByRole('listitem').filter({has:page.getByText(tag,{exact:true})});
      await button(line,ru.puIssue).click();
      const dialog=page.getByRole('dialog');
      await button(dialog,'Забирает сам клиент · Лина Пример').click();
      await expect(dialog.getByLabel(ru.puVerified,{exact:true})).not.toBeChecked();
      await dialog.getByLabel(ru.puVerified,{exact:true}).check();
      await button(dialog,ru.puConfirm).click();
      await expect(pickup.locator('[data-issued="true"]')).toHaveCount(index+1);
      if(index===0) {
        await expect(pickup.locator('[data-issued="false"] .pu-location')).toContainText('B-02');
        await scan.fill(tag);await scan.press('Enter');
        await expect(pickup).toContainText(ru.puAlready);
        await expect(pickup.locator('[data-issued="true"]')).toHaveCount(1);
        const counts=pickup.getByTestId('pickup-counts');
        await expect(counts).toContainText(ru.puIssued+' 1 пара');
        await expect(counts).toContainText(ru.puInStudio+' 1 пара');
        await expect(counts.locator('rs-readout[rolling]')).toHaveCount(0);
        await pickup.screenshot({path:info.outputPath('partial-pickup.png'),animations:'disabled'});
      }
    }
    await nav(lead,ru.navStock).click();
    await expect(lead.getByText(/488 мл/).first()).toBeVisible();
    const cycleMs=Date.now()-start;

    await customer(page,'Тест Семья');
    await pair(page,'sneaker',true);
    await register(page,['A-03']);
    await choose(page,0,[/M · Низкая обувь/]);
    await agree(page,/69,99/);
    await expect(page.getByTestId('pricing-accepted')).toContainText('Семейный тариф M');
    await button(page,'Deutsch').click();
    await expect(page.getByTestId('pricing-accepted')).toContainText('Familienpreis M');
    await button(page,'Русский').click();
    await customer(page,'Тест Чемодан');
    await button(page,'Добавить позицию').click();
    const edit=page.getByTestId('order-editor');
    await edit.getByLabel('Единица',{exact:true}).selectOption('piece');
    await edit.getByLabel('Вид изделия').selectOption({label:'Большой чемодан'});
    await edit.getByLabel('Лёгкое загрязнение').check();
    await button(edit,'Сохранить позицию').click();
    await register(page,['B-01']);
    await choose(page,0,[/Большой чемодан/]);
    await agree(page,/49,99/);
    await writeFile(info.outputPath('journey.json'),JSON.stringify({browser:info.project.name,orderNumber,assets,tags,agreedCents:5697,services:3,
      openingMl:500,closingMl:488,issued:2,duplicateIssue:false,familyGrossCents:6999,caseGrossCents:4999,visitPhotos:2,intakeMs,cycleMs},null,2));
  } finally {await lead.close();await master.close();}
});

test('Reception reads all published poster positions with VAT included in the order total', async ({ page, browser }, info) => {
  const manager = await browser.newPage({ baseURL: 'http://127.0.0.1:4318' });
  try {
    await signIn(manager, 'management', { navigate: false });
    const publication = await command(manager, 'install-studio-list', {
      commandId: randomUUID(), taxConfigurationId: null,
    });
    await expect(publication).toBeOK();
  } finally {
    await manager.close();
  }

  await enter(page, 'reception');
  const session = (await sessionState(page.request)).session!;
  expect(session.employee.roles).toEqual(['Reception']);
  expect(session.permissions).toContain('catalog:read');
  expect(session.permissions).not.toContain('catalog:manage');
  await nav(page, ru.navSettings).click();
  await page.getByRole('link', { name: ru.pricingOpenCatalog + ' →' }).click();

  const grossByCode: Record<string, string> = {
    RS_SHOE_S: '16,99', RS_SHOE_M: '19,99', RS_SHOE_L: '29,99', RS_SMALL: '16,99',
    RS_CASE_SM: '39,99', RS_CASE_L: '49,99', RS_BUGGY: '59,99', RS_DOUBLE_SEAT: '79,99',
    RS_PROTECT: '6,99', RS_INTENSIVE: '9,99', RS_WHITE_SOLE: '14,99',
  };
  const afterInspection = ['RS_BAGS', 'RS_SPORT', 'RS_LUGGAGE', 'RS_BABY', 'RS_HOME', 'RS_MOTOR', 'RS_LEATHER', 'RS_SPECIAL'];
  const cards = page.getByTestId('catalog-service-row');
  const sheet = page.locator('.studio-sheet');
  await sheet.locator('summary').click();
  const publishedCards = [];
  for (const [language, copy] of [['ru', ru], ['de', german]] as const) {
    if (language === 'de') await button(page, 'Deutsch').click();
    await expect(cards).toHaveCount(19);
    await expect(page.getByText(copy.pricingCatalogReadOnly)).toBeVisible();
    await expect(page.getByTestId('catalog-create-service')).toHaveCount(0);
    await expect(page.getByTestId('catalog-edit-price')).toHaveCount(0);
    await expect(sheet.getByRole('button')).toHaveCount(0);
    await expect(sheet.getByText(copy.studioPosterVat)).toBeVisible();
    await expect(sheet.locator('dt')).toHaveCount(19);
    for (const [category, total] of [['S', '57,99'], ['M', '69,99'], ['L', '109,99']] as const) {
      const entry = sheet.locator('.studio-rate-list > div').filter({ has: page.locator('dt').filter({ hasText: new RegExp('^' + category + ' ·') }) });
      await expect(entry.locator('dd')).toContainText(total);
    }
    for (const [code, amount] of Object.entries(grossByCode)) {
      const card = cards.filter({ hasText: code + ' ·' });
      await expect(card.getByRole('heading')).toHaveText(/\S/);
      const price = card.getByTestId('catalog-price-row');
      await expect(price).toHaveCount(1);
      await expect(price.locator('.pricing-money')).toHaveText(amount + ' €');
      await expect(price).toContainText(copy.pricingIncludedVat.replace('{rate}', '19'));
    }
    for (const code of afterInspection) {
      const card = cards.filter({ hasText: code + ' ·' });
      await expect(card.getByRole('heading')).toHaveText(/\S/);
      await expect(card.getByText(copy.pricingAfterInspection)).toBeVisible();
      await expect(card.getByTestId('catalog-price-row')).toHaveCount(0);
    }
    const priced = await cards.getByTestId('catalog-price-row').count();
    publishedCards.push({ language, cards: await cards.count(), grossPrices: priced,
      afterInspection: await cards.getByText(copy.pricingAfterInspection).count() });
    await sheet.screenshot({ path: info.outputPath('published-catalog-' + language + '.png'), animations: 'disabled' });
  }
  await button(page, 'Русский').click();
  const { intake } = await registered(page, 'B2C', [{ category: 'Sneaker', size: '42' }]);
  await page.goto('/orders/' + intake.id);
  await page.getByTestId('pricing-create-draft').click();
  await choose(page, 0, [/M · Низкая обувь/]);
  const amounts = page.getByTestId('pricing-totals').locator('.order-quantity-summary dd');
  await expect(amounts).toHaveText(['16,80 €', '3,19 €', '19,99 €']);
  await choose(page, 0, [/Защитная пропитка/]);
  await expect(amounts).toHaveText(['22,67 €', '4,31 €', '26,98 €']);
  await writeFile(info.outputPath('published-catalog.json'), JSON.stringify({
    browser: info.project.name, role: session.employee.roles, catalog: publishedCards,
    lowShoeAndProtection: await amounts.allTextContents(),
  }, null, 2));
});
