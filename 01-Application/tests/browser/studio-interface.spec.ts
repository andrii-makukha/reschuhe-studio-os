import {expect, test, type Page} from '@playwright/test';
import {writeFile} from 'node:fs/promises';
import {dayText} from '../../src/day-summary/text';
import {getMessages, type Locale} from '../../src/localization/messages';
import {cardText} from '../../src/order-card/text';
import {healthText} from '../../src/reports/system-health-text';
import {accessOrigin, signIn} from '../support/access-browser';
import {agree, price, registered, service, tax} from '../support/pricing-browser';

const screens = ['/login', '/customers', '/orders', '/processing', '/shifts', '/inventory', '/operations'];
const locales = ['de','ru'] as const;

async function language(page: Page, locale: Locale) {
  const button = page.locator('.language-selector button[lang="'+locale+'"]');
  if (await button.getAttribute('aria-pressed') !== 'true') await button.click();
  await expect(button).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('html')).toHaveAttribute('lang',locale);
  await expect(page).toHaveTitle(getMessages(locale).browserTitle);
}

async function openSection(page: Page, path: string, heading: string) {
  await page.locator('.sidebar nav a[href="'+path+'"]').click();
  await expect(page.locator('main h1')).toHaveText(heading);
}

test('staff navigate the bilingual studio with reduced motion and choose the language of the customer order card independently', async ({page,browser},info) => {
  test.setTimeout(100000);
  const desk = await browser.newPage({baseURL:accessOrigin,reducedMotion:'reduce'});
  const master = await browser.newPage({baseURL:accessOrigin,reducedMotion:'reduce'});
  const issues: string[] = [];
  for (const visitor of [page,desk,master]) {
    visitor.on('pageerror',error=>issues.push(error.name));
    visitor.on('response',response=>{
      if (response.url().startsWith(accessOrigin+'/inventory/images/') && !response.ok())
        issues.push('inventory image HTTP '+response.status());
    });
  }
  try {
    await page.goto('/login');
    const scene = page.locator('.atelier-entry');
    await page.emulateMedia({reducedMotion:'no-preference'});
    await expect(scene).toHaveAttribute('data-paused','false');
    await page.emulateMedia({reducedMotion:'reduce'});
    for (const locale of locales) {
      await language(page,locale);
      await expect(scene.locator('.atelier-edition')).toHaveText('ReSchuhe Studio');
      await expect(scene.getByRole('heading')).toHaveText(locale==='de'?'Willkommen im Studio.':'Добро пожаловать в студию.');
      await expect(scene).toHaveAttribute('data-paused','true');
      await expect(scene.locator('.atelier-glass[data-visible=true] .atelier-object')).toHaveCSS('animation-name','none');
      const angle = scene.getByRole('button',{name:getMessages(locale).atelierAngle});
      await angle.focus();
      await page.keyboard.press('Enter');
      await expect(angle).toHaveAttribute('aria-pressed',locale==='de'?'true':'false');
    }

    await signIn(page,'management');
    await signIn(desk,'reception');
    await signIn(master,'processing');
    const {intake} = await registered(desk,'B2C',[{}]);
    const offering = await service(page,{nameDe:'TEST Schuhreinigung',nameRu:'TEST Чистка обуви'});
    const vat = await tax(page);
    const edition = await price(page,offering.receipt.entityId,vat.receipt.entityId);
    await agree(page,intake,offering.receipt.entityId,edition.entityId);

    for (const locale of locales) {
      const labels=getMessages(locale);
      await language(desk,locale);
      await openSection(desk,'/customers',labels.navCustomers);
      await expect(desk.getByTestId('customer-create')).toBeEnabled();
      await openSection(desk,'/orders',labels.navOrders);
      await desk.getByRole('link',{name:intake.number!,exact:true}).click();
      await expect(desk.locator('main h1')).toHaveText(intake.number!);
      const card=desk.getByTestId('order-card');
      const prepare=locale==='de'?'Auftragskarte vorbereiten':'Подготовить карту заказа';
      await card.getByRole('button',{name:prepare,exact:true}).click();
      const documentLocale = locale==='de'?'ru':'de';
      const preview=card.getByTestId('order-card-content');
      // T-005: choosing the language that is already shown keeps the loaded card (it stayed on "Loading…" before).
      await expect(preview).toHaveAttribute('lang','de');
      await card.getByLabel(cardText[locale].language).selectOption('de');
      await expect(preview).toHaveAttribute('lang','de');
      await card.getByLabel(cardText[locale].language).selectOption(documentLocale);
      await expect(preview).toHaveAttribute('lang',documentLocale);
      await expect(preview).toContainText(cardText[documentLocale].copy);
      await expect(preview).toContainText(documentLocale==='de'?'TEST Schuhreinigung':'TEST Чистка обуви');
      await expect(preview).toContainText(intake.number!);
      await expect(desk.locator('html')).toHaveAttribute('lang',locale);
      await preview.screenshot({path:info.outputPath('customer-card-'+documentLocale+'.png')});

      await language(master,locale);
      await openSection(master,'/shifts',labels.shTitle);
      await openSection(master,'/processing',labels.queueTitle);
      await expect(master.locator('main')).not.toContainText(/ReSchuhe Atelier|Ателье ReSchuhe/i);

      await language(page,locale);
      await openSection(page,'/inventory',labels.navInventory);
      const materials=page.locator('.inventory-cards svg image');
      await expect(materials).toHaveCount(8);
      const readableImages = await materials.evaluateAll(redraws=>Promise.all(redraws.map(node=>{
        const image = new Image();
        image.src = node.getAttribute('href')!;
        return image.decode().then(()=>image.naturalWidth>0).catch(()=>false);
      })));
      expect(readableImages).toEqual(Array(8).fill(true));
      await openSection(page,'/operations',dayText[locale].title);
      await expect(page.locator('.environment-tag')).toHaveText(locale==='de'?'Entwicklung':'Разработка');
      await expect(page.locator('.application-footer')).toHaveText(labels.foundationNotice);
      await page.getByTestId('health-open').click();
      await expect(page.locator('main h1')).toHaveText(healthText[locale].title);
      const attention=page.getByTestId('health-attention');
      await expect(attention.getByRole('heading')).toHaveText(healthText[locale].attention);
      await expect(attention.locator('.sh-signals i').first()).toHaveCSS('animation-name','none');
      await expect(page.getByTestId('health-refresh')).toBeEnabled();
      expect(await page.locator('main').evaluate(el=>el.getAnimations({subtree:true}).filter(a=>a.playState==='running').length)).toBe(0);
    }
    expect(issues).toEqual([]);
    await writeFile(info.outputPath('interface-check.json'), JSON.stringify({
      engine:info.project.name,version:browser.version(),locales,screens,roles:['reception','processing','management'],
      customerCardLocalesIndependent:true,reducedMotion:true,keyboardAngle:true,inventoryImages:8,unexpectedPageErrors:issues.length,
    },null,2));
  } finally {
    await desk.close();
    await master.close();
  }
});
