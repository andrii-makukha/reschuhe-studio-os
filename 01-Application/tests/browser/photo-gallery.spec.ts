import AxeBuilder from '@axe-core/playwright';
import { expect,test,type Locator,type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { german as de } from '../../src/localization/dictionaries/german';
import { russian as ru } from '../../src/localization/dictionaries/russian';
import type { AssetVisit,OrderPage } from '../../src/order-workspace/order-contract';
import { PHOTO_THUMB_LONG_SIDE } from '../../src/photos/photo-strip';
import { accessOrigin,sessionState,signIn } from '../support/access-browser';
import { data,post,registered } from '../support/pricing-browser';

// S11 / F65.2 (owner 14.12.2026): the photos of a pair are visible at once as small thumbnails shaped like the photo,
// and a gallery over the card shows each photo whole, with arrows, ← →, Esc, ×, a counter and a swipe.
const shot=(name:string,project:string)=>`../05-Test-Reports/s11-f65-2-gallery/${name}-${project}${process.env.RS_BROWSER_RUN?`-${process.env.RS_BROWSER_RUN}`:''}.png`;
const colours=['#8a5a3c','#3c6e8a','#6a8a3c','#8a3c6e','#5a5a5a','#a07a2c','#2c7aa0','#7a2ca0','#2ca07a','#a02c4a'];
async function picture(width:number,height:number,colour:string){
  // A synthetic photo: a coloured field with a light band, so the whole frame (no crop) is visible in the screenshots.
  const band=Buffer.from(`<svg width="${width}" height="${height}"><rect x="0" y="0" width="${width}" height="${height}" fill="${colour}"/><rect x="${width*.1}" y="${height*.1}" width="${width*.8}" height="${height*.8}" fill="none" stroke="#ffffff" stroke-width="${Math.max(6,Math.round(Math.min(width,height)/40))}"/></svg>`);
  return sharp(band).jpeg({quality:85}).toBuffer();
}

async function pairWithPhotos(page:Page){
  const {intake}=await registered(page,'B2C',[{}]);const item=intake.items[0]!;
  const history=await data<OrderPage<AssetVisit>>(await post(page,'order-workspace','asset-history',{id:item.assetId,accountId:intake.customer.id,kind:'B2C'}));
  const visitId=history.items[0]!.visitId,csrf=(await sessionState(page.request)).session!.csrfToken;
  let count=0;
  const add=async(width:number,height:number,stage:'before'|'after'|'defect',caption:string)=>{
    const response=await page.request.post('/api/passport/upload',{headers:{Origin:accessOrigin,'Content-Type':'application/octet-stream','X-CSRF-Token':csrf,'X-Visit-Id':visitId,
      'X-Command-Id':randomUUID(),'X-Photo-Details':encodeURIComponent(JSON.stringify({stage,angle:'overall',caption}))},data:await picture(width,height,colours[count++ % colours.length]!)});
    expect(response.status(),await response.text()).toBe(200);
  };
  return {orderId:intake.id,add};
}
async function both(page:Page,target:Locator,name:string,project:string){
  for(const theme of ['light','dark'] as const){
    await page.evaluate(value=>{document.documentElement.dataset.theme=value;},theme);
    await target.evaluate(node=>Promise.all([...node.querySelectorAll('img')].map(img=>img.decode().catch(()=>undefined))));
    await target.screenshot({path:shot(`${name}-${theme}`,project),animations:'disabled'});
    const contrast=await new AxeBuilder({page}).include(await target.evaluate(node=>node.id?'#'+node.id:node.tagName==='DIALOG'?'dialog[open]':'[data-testid="order-composition"]')).withRules(['color-contrast']).analyze();
    expect(contrast.violations.flatMap(v=>v.nodes.map(n=>theme+' '+n.target.join(' ')))).toEqual([]);
  }
  await page.evaluate(()=>{document.documentElement.dataset.theme='light';});
}

test('the pair card shows its photos at once as thumbnails, and the gallery shows each whole',async({page},info)=>{
  test.setTimeout(180_000);
  await signIn(page,'reception',{navigate:false});
  const m=info.project.name==='webkit'?ru:de,project=info.project.name+'-'+(m===ru?'ru':'de');
  const {orderId,add}=await pairWithPhotos(page);
  await add(800,400,'before','TEST quer');
  const open=async()=>{
    await page.goto('/orders/'+orderId);
    if(m===ru&&await page.getByRole('button',{name:de.russianLanguage,exact:true}).isVisible())await page.getByRole('button',{name:de.russianLanguage,exact:true}).click();
    const card=page.getByTestId('order-composition').getByTestId('order-item').first();
    await expect(card.getByTestId('visit-gallery')).toBeVisible();return card;
  };

  // One photo: visible without pressing "add photo", which is only a separate button.
  let card=await open();
  await expect(card.locator('.rs-photo')).toHaveCount(1);
  await expect(card.locator('.rs-photo img')).toHaveJSProperty('naturalWidth',480);
  await expect(card.getByRole('button',{name:m.ppAdd,exact:true})).toBeVisible();
  await expect(card.locator('form')).toHaveCount(0);
  await both(page,card,'card-1-photo',project);

  // Four photos: landscape, portrait and square keep their shape; the long side is the thumbnail size.
  await add(400,800,'before','TEST hoch');await add(600,600,'after','TEST quadratisch');await add(1200,500,'defect','TEST Schaden');
  card=await open();
  await expect(card.locator('.rs-photo')).toHaveCount(4);
  const long=PHOTO_THUMB_LONG_SIDE;
  for(const [orientation,width,height] of [['landscape',long,long/2],['portrait',long/2,long],['square',long,long]] as const){
    const thumb=card.locator(`.rs-photo[data-orientation="${orientation}"] .rs-photo-thumb`).first();
    const box=(await thumb.boundingBox())!;
    expect(Math.abs(box.width-width),orientation+' width').toBeLessThanOrEqual(1);
    expect(Math.abs(box.height-height),orientation+' height').toBeLessThanOrEqual(1);
    // The picture fills the frame without being cropped: object-fit contain inside a box of the photo's own shape.
    expect(await thumb.locator('img').evaluate(img=>getComputedStyle(img).objectFit)).toBe('contain');
  }
  // All thumbnails of a stage sit in one row that wraps.
  const before=card.locator('[data-phase="before"] .rs-photo-thumb');
  const [first,second]=[(await before.nth(0).boundingBox())!,(await before.nth(1).boundingBox())!];
  expect(Math.abs(first.y-second.y)).toBeLessThanOrEqual(1);
  expect(second.x).toBeGreaterThan(first.x);
  await both(page,card,'card-4-photos',project);

  // The gallery: the whole photo in display size, the counter and caption, arrows, keys, a swipe, Esc.
  // Open the landscape photo (800 × 400); the gallery runs through the stages in order, the newest first within a stage.
  const thumbs=card.locator('.rs-photo');const ids=await thumbs.evaluateAll(nodes=>nodes.map(node=>node.getAttribute('data-orientation')));
  const start=ids.indexOf('landscape');expect(start).toBeGreaterThanOrEqual(0);
  await thumbs.nth(start).locator('.rs-photo-thumb').click();
  const gallery=page.getByTestId('photo-gallery'),counter=page.getByTestId('photo-gallery-counter'),image=page.getByTestId('photo-gallery-image');
  const at=(n:number)=>expect(counter).toHaveText(`${n+1} / 4`);
  await at(start);
  await expect(image).toHaveJSProperty('naturalWidth',800);
  await expect(gallery).toContainText(m.ppOverall);
  const fit=await image.evaluate(img=>{const r=img.getBoundingClientRect();return {style:getComputedStyle(img).objectFit,ratio:r.width/r.height,inside:r.bottom<=innerHeight+1&&r.right<=innerWidth+1};});
  expect(fit.style).toBe('contain');expect(Math.abs(fit.ratio-2)).toBeLessThan(.02);expect(fit.inside).toBe(true);
  await both(page,page.locator('dialog[open]'),'gallery-open',project);
  // Walk to the first photo with ←, then forward with →, the on-screen arrow and a swipe.
  for(let n=start;n>0;n--)await page.keyboard.press('ArrowLeft');
  await at(0);await expect(gallery.getByRole('button',{name:m.phPrevious})).toBeDisabled();
  await page.keyboard.press('ArrowLeft');await at(0);
  await page.keyboard.press('ArrowRight');await at(1);
  await gallery.getByRole('button',{name:m.phNext}).click();await at(2);
  await gallery.getByRole('button',{name:m.phPrevious}).click();await at(1);
  const stage=gallery.locator('.rs-gallery-stage'),area=(await stage.boundingBox())!,y=area.y+area.height/2;
  await stage.dispatchEvent('pointerdown',{pointerType:'touch',clientX:area.x+area.width*.7,clientY:y,isPrimary:true});
  await stage.dispatchEvent('pointerup',{pointerType:'touch',clientX:area.x+area.width*.3,clientY:y+4,isPrimary:true});
  await at(2);
  await page.keyboard.press('ArrowRight');await at(3);
  await expect(gallery.getByRole('button',{name:m.phNext})).toBeDisabled();
  await page.keyboard.press('ArrowRight');await at(3);
  await page.keyboard.press('Escape');await expect(gallery).toHaveCount(0);
  await thumbs.nth(1).locator('.rs-photo-thumb').click();await at(1);
  await page.getByRole('dialog').getByRole('button',{name:m.close,exact:true}).click();await expect(gallery).toHaveCount(0);

  // Ten photos: still small, still in rows that wrap inside the card.
  for(let n=0;n<6;n++)await add(n%3===0?500:900,n%3===0?900:600,n%2?'after':'before','TEST '+(n+5));
  card=await open();
  await expect(card.locator('.rs-photo')).toHaveCount(10);
  const cardBox=(await card.boundingBox())!;
  for(const thumb of await card.locator('.rs-photo-thumb').all()){const box=(await thumb.boundingBox())!;expect(Math.max(box.width,box.height)).toBeLessThanOrEqual(long+1);expect(box.x+box.width).toBeLessThanOrEqual(cardBox.x+cardBox.width+1);}
  await both(page,card,'card-10-photos',project);
});
