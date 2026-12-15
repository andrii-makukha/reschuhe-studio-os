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
  const add=async(width:number,height:number,stage:'before'|'after'|'defect',caption:string,angle:'overall'|'side'|'sole'|'detail'='overall',replaces?:string)=>{
    const details=replaces?{stage,angle,caption,replaces,reason:'TEST better light'}:{stage,angle,caption};
    const response=await page.request.post('/api/passport/upload',{headers:{Origin:accessOrigin,'Content-Type':'application/octet-stream','X-CSRF-Token':csrf,'X-Visit-Id':visitId,
      'X-Command-Id':randomUUID(),'X-Photo-Details':encodeURIComponent(JSON.stringify(details))},data:await picture(width,height,colours[count++ % colours.length]!)});
    expect(response.status(),await response.text()).toBe(200);
    return ((await response.json()) as {data:{id:string}}).data.id;
  };
  return {orderId:intake.id,add};
}
async function both(page:Page,target:Locator,name:string,project:string){
  for(const theme of ['light','dark'] as const){
    await page.evaluate(value=>{document.documentElement.dataset.theme=value;},theme);
    // Every preview is loaded before the picture is taken (no empty frames in the screenshots).
    await expect(target.locator('.rs-photo-wait, .rs-gallery-wait')).toHaveCount(0);
    await expect.poll(()=>target.evaluate(node=>[...node.querySelectorAll('img')].every(img=>img.complete&&img.naturalWidth>0))).toBe(true);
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
  // No caption under a thumbnail: the description is the hover tip (and the gallery's one caption).
  await expect(card.locator('.rs-photo figcaption')).toHaveCount(0);
  await expect(card.locator('.rs-photo-thumb')).toHaveAttribute('title',/TEST quer/);
  // Requests about the photos: one line until opened, no empty panel; no empty space above the visit condition.
  await expect(card.getByTestId('visit-privacy')).toHaveJSProperty('tagName','P');
  await expect(card.locator('.privacy-panel')).toHaveCount(0);
  const identity=(await card.locator('.order-item-identity').boundingBox())!,condition=(await card.locator('.customer-form-details > summary').boundingBox())!;
  expect(condition.y-(identity.y+identity.height)).toBeLessThanOrEqual(6);
  await both(page,card,'card-1-photo',project);

  // Four photos: landscape, portrait and square keep their shape; the long side is the thumbnail size.
  await add(400,800,'before','TEST hoch');await add(600,600,'after','TEST quadratisch');await add(1200,500,'defect','TEST Schaden');
  card=await open();
  await expect(card.locator('.rs-photo')).toHaveCount(4);
  // Geometry is measured once the card has settled (F65.3 motion is short, but it is motion).
  await expect.poll(()=>card.evaluate(node=>node.getAnimations({subtree:true}).filter(a=>a.playState==='running').length)).toBe(0);
  const long=PHOTO_THUMB_LONG_SIDE;
  for(const [orientation,width,height] of [['landscape',long,long/2],['portrait',long/2,long],['square',long,long]] as const){
    const thumb=card.locator(`.rs-photo[data-orientation="${orientation}"] .rs-photo-thumb`).first();
    const box=(await thumb.boundingBox())!;
    expect(Math.abs(box.width-width),orientation+' width').toBeLessThanOrEqual(1);
    expect(Math.abs(box.height-height),orientation+' height').toBeLessThanOrEqual(1);
    // The picture fills the frame without being cropped: object-fit contain inside a box of the photo's own shape.
    expect(await thumb.locator('img').evaluate(img=>getComputedStyle(img).objectFit)).toBe('contain');
  }
  // The place of a thumbnail is the thumbnail itself; the gap is the same 6 px; a row is aligned on the bottom edge.
  for(const item of await card.locator('.rs-photo').all()){
    const [place,thumb]=[(await item.boundingBox())!,(await item.locator('.rs-photo-thumb').boundingBox())!];
    expect(Math.abs(place.width-thumb.width)).toBeLessThanOrEqual(.5);
  }
  const before=card.locator('[data-phase="before"] .rs-photo-thumb');
  const [first,second]=[(await before.nth(0).boundingBox())!,(await before.nth(1).boundingBox())!];
  expect(Math.abs(second.x-(first.x+first.width)-6)).toBeLessThanOrEqual(.5);
  expect(Math.abs((first.y+first.height)-(second.y+second.height))).toBeLessThanOrEqual(.5);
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
  // One place for the caption: the heading; below the photo only the counter.
  await expect(page.locator('dialog[open] h2')).toContainText(m.ppOverall+' · TEST quer');
  await expect(gallery.locator('.rs-gallery-meta')).toHaveText(`${start+1} / 4`);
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
  const boxes=await Promise.all((await card.locator('[data-phase="before"] .rs-photo-thumb').all()).map(async thumb=>(await thumb.boundingBox())!));
  for(const box of boxes){expect(Math.max(box.width,box.height)).toBeLessThanOrEqual(long+1);expect(box.x+box.width).toBeLessThanOrEqual(cardBox.x+cardBox.width+1);}
  // Neighbours in one row: the same 6 px gap and the same bottom edge, whatever their shape.
  for(let n=1;n<boxes.length;n++){const [a,b]=[boxes[n-1]!,boxes[n]!];if(b.x<a.x)continue;
    expect(Math.abs(b.x-(a.x+a.width)-6)).toBeLessThanOrEqual(.5);expect(Math.abs((a.y+a.height)-(b.y+b.height))).toBeLessThanOrEqual(.5);}
  await both(page,card,'card-10-photos',project);
});

// ---------------------------------------------------------------------------------------------------------------
// S11 / F65.3 (owner 15.12.2026): nothing jumps. The gallery is one still frame; a filter keeps the card in place;
// "Reduce motion" means no animation at all. Short WebKit videos of each motion go to the report.
const motionReport=(name:string)=>`../05-Test-Reports/s11-f65-3-motion/${name}${process.env.RS_BROWSER_RUN?`-${process.env.RS_BROWSER_RUN}`:''}.webm`;
async function motionPair(page:Page){
  const pair=await pairWithPhotos(page);
  const first=await pair.add(800,400,'before','TEST quer');
  await pair.add(400,800,'before','TEST hoch','sole');await pair.add(600,600,'after','TEST quadratisch','side');await pair.add(1200,500,'defect','TEST Schaden','detail');
  await pair.add(800,400,'before','TEST quer neu','overall',first);
  return pair;
}
async function openCard(page:Page,orderId:string){
  await page.goto('/orders/'+orderId);
  const card=page.getByTestId('order-composition').getByTestId('order-item').first();
  await expect(card.locator('.rs-photo img')).toHaveCount(4);
  await card.evaluate(node=>Promise.all([...node.querySelectorAll('img')].map(img=>img.decode().catch(()=>undefined))));
  return card;
}
/** Boxes of the gallery's still parts and whether a picture is in the frame, sampled every frame while a real key or click turns it. */
async function watchGallery(page:Page,act:()=>Promise<void>,ms=450){
  await page.evaluate(()=>{
    const w=window as unknown as {watch:{problems:string[];stop:boolean}};
    const parts=()=>{const d=document.querySelector('dialog[open]')!;return {dialog:d,frame:d.querySelector('.rs-gallery-frame'),previous:d.querySelector('[data-direction="previous"]'),next:d.querySelector('[data-direction="next"]'),close:d.querySelector('.dialog-heading .button'),heading:d.querySelector('.dialog-heading h2'),counter:d.querySelector('.rs-gallery-counter')};};
    const box=(n:Element|null)=>{const r=n!.getBoundingClientRect();return [r.left,r.top,r.width,r.height].map(v=>Math.round(v*2)/2).join(',');};
    const start=parts(),first=Object.fromEntries(Object.entries(start).map(([k,n])=>[k,box(n)]));
    w.watch={problems:[],stop:false};
    const tick=()=>{
      const now=parts();
      for(const [k,n] of Object.entries(now)){if(n!==start[k as keyof typeof start])w.watch.problems.push(k+' replaced');else if(box(n)!==first[k])w.watch.problems.push(k+' moved '+first[k]+' → '+box(n));}
      if(!document.querySelector('dialog[open] .rs-gallery-frame img'))w.watch.problems.push('empty frame');
      if(!w.watch.stop)requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await act();await page.waitForTimeout(ms);
  return page.evaluate(()=>{const w=window as unknown as {watch:{problems:string[];stop:boolean}};w.watch.stop=true;return [...new Set(w.watch.problems)];});
}

test('F65.3: turning the gallery changes only the picture; the frame, heading, arrows and counter stay',async({page})=>{
  test.setTimeout(120_000);
  await signIn(page,'reception',{navigate:false});
  const {orderId}=await motionPair(page);
  const card=await openCard(page,orderId);
  await card.locator('.rs-photo-thumb').first().click();
  const counter=page.getByTestId('photo-gallery-counter');
  await expect(counter).toHaveText('1 / 4');await expect(page.getByTestId('photo-gallery-image')).toBeVisible();
  await page.waitForTimeout(400);
  // Three turns in a row (keys and the on-screen arrow): the same elements, the same boxes, never an empty frame.
  const key=()=>page.keyboard.press('ArrowRight'),arrow=()=>page.locator('dialog[open] [data-direction="next"]').click();
  expect(await watchGallery(page,key)).toEqual([]);await expect(counter).toHaveText('2 / 4');
  expect(await watchGallery(page,arrow)).toEqual([]);await expect(counter).toHaveText('3 / 4');
  expect(await watchGallery(page,key)).toEqual([]);await expect(counter).toHaveText('4 / 4');
  // Every photo — landscape, portrait, square — sits whole inside the fixed frame once it has settled.
  for(let n=0;n<4;n++){
    await expect.poll(()=>page.evaluate(()=>document.querySelector('dialog[open]')!.getAnimations({subtree:true}).filter(a=>a.playState==='running').length)).toBe(0);
    const inside=await page.evaluate(()=>{const f=document.querySelector('dialog[open] .rs-gallery-frame')!.getBoundingClientRect(),i=document.querySelector('dialog[open] .rs-gallery-image')!.getBoundingClientRect();
      return i.width>0&&i.left>=f.left-.5&&i.right<=f.right+.5&&i.top>=f.top-.5&&i.bottom<=f.bottom+.5;});
    expect(inside,'photo '+(4-n)+' inside the frame').toBe(true);
    if(n<3){await page.keyboard.press('ArrowLeft');await expect(counter).toHaveText(`${3-n} / 4`);}
  }
  await page.keyboard.press('ArrowRight');
  // The neighbours were loaded ahead: the picture of the next photo is already there when turning back.
  await page.keyboard.press('ArrowLeft');await expect(page.getByTestId('photo-gallery-image')).toHaveAttribute('data-photo',/.+/);
  await page.keyboard.press('Escape');await expect(page.getByTestId('photo-gallery')).toHaveCount(0);
  await expect(card.locator('.rs-photo-thumb').first()).toBeVisible();
});

test('F65.3: the angle filter and earlier versions keep the card in place and the scroll position',async({page})=>{
  test.setTimeout(120_000);
  // A short window, so there is page below the card and the browser never has to pull the page up at its end.
  await page.setViewportSize({width:1280,height:520});
  await signIn(page,'reception',{navigate:false});
  const {orderId}=await motionPair(page);
  const card=await openCard(page,orderId);
  const gallery=card.getByTestId('visit-gallery'),select=gallery.locator('.pp-filters select'),versions=gallery.locator('.pp-filters input[type="checkbox"]');
  // In the middle of the window (not under the sticky header), so the test itself never has to scroll to reach the filter.
  await select.evaluate(node=>node.scrollIntoView({block:'center'}));
  const still=()=>expect.poll(()=>gallery.evaluate(node=>node.getAnimations({subtree:true}).filter(a=>a.playState==='running').length)).toBe(0);
  /** While a change settles: the gallery never empties to a loading line, its height moves only between the old and the new value, the page does not scroll. */
  const settle=async(change:()=>Promise<void>,count:number)=>{
    await still();
    const before=await page.evaluate(()=>({y:scrollY,h:document.querySelector('[data-testid="visit-gallery"]')!.getBoundingClientRect().height,room:document.documentElement.scrollHeight-scrollY-innerHeight}));
    const top=(await select.boundingBox())!.y;
    await page.evaluate(()=>{const w=window as unknown as {samples:number[];loading:boolean;stop:boolean};w.samples=[];w.loading=false;w.stop=false;
      const tick=()=>{const g=document.querySelector('[data-testid="visit-gallery"]')!;w.samples.push(g.getBoundingClientRect().height);if(g.querySelector(':scope > p[role="status"]'))w.loading=true;if(!w.stop)requestAnimationFrame(tick);};requestAnimationFrame(tick);});
    await change();
    await expect(gallery.locator('.rs-photo')).toHaveCount(count);
    await page.waitForTimeout(450);
    const seen=await page.evaluate(()=>{const w=window as unknown as {samples:number[];loading:boolean;stop:boolean};w.stop=true;return {samples:w.samples,loading:w.loading,y:scrollY,h:document.querySelector('[data-testid="visit-gallery"]')!.getBoundingClientRect().height};});
    expect(seen.loading,'the card emptied to a loading line').toBe(false);
    expect(before.room,'room below the card').toBeGreaterThan(Math.abs(before.h-seen.h));
    expect(Math.abs(seen.y-before.y),'the page scrolled').toBeLessThanOrEqual(1);
    expect(Math.abs((await select.boundingBox())!.y-top),'the filter moved on screen').toBeLessThanOrEqual(1);
    const low=Math.min(before.h,seen.h)-1,high=Math.max(before.h,seen.h)+1;
    expect(seen.samples.filter(h=>h<low||h>high),'the card jumped outside the old and new height: '+before.h+' → '+seen.h+' '+seen.samples.map(Math.round).join(' ')).toEqual([]);
  };
  await settle(async()=>{await select.selectOption('sole');},1);
  await settle(async()=>{await select.selectOption('all');},4);
  await settle(()=>versions.check(),5);
  await settle(()=>versions.uncheck(),4);
});

test('F65.3: with Reduce motion nothing moves',async({page})=>{
  test.setTimeout(120_000);
  await page.emulateMedia({reducedMotion:'reduce'});
  await signIn(page,'reception',{navigate:false});
  const {orderId}=await motionPair(page);
  const card=await openCard(page,orderId);
  const running=()=>page.evaluate(async()=>{let most=0;for(let n=0;n<12;n++){await new Promise(r=>requestAnimationFrame(r));most=Math.max(most,document.getAnimations().filter(a=>a.playState==='running').length);}return most;});
  await card.locator('.rs-photo-thumb').first().click();expect(await running()).toBe(0);
  await page.keyboard.press('ArrowRight');expect(await running()).toBe(0);
  await page.keyboard.press('Escape');await expect(page.getByTestId('photo-gallery')).toHaveCount(0);expect(await running()).toBe(0);
  await card.locator('.pp-filters select').selectOption('sole');await expect(card.locator('.rs-photo')).toHaveCount(1);expect(await running()).toBe(0);
  // Without Reduce motion the same steps do animate (the check above is not empty by accident).
  await page.emulateMedia({reducedMotion:'no-preference'});
  await card.locator('.pp-filters select').selectOption('all');
  const animated=await page.evaluate(async()=>{let most=0;for(let n=0;n<8;n++){await new Promise(r=>requestAnimationFrame(r));most=Math.max(most,document.getAnimations().length);}return most;});
  expect(animated).toBeGreaterThan(0);
});

test('F65.3 evidence: WebKit videos of the gallery and the filters',async({browser},info)=>{
  test.skip(info.project.name!=='webkit','The app runs on WebKit; the videos are recorded there.');
  test.setTimeout(240_000);
  const size={width:1280,height:720};
  const record=async(name:string,scene:(page:Page,card:Locator)=>Promise<void>)=>{
    const context=await browser.newContext({baseURL:accessOrigin,viewport:size,recordVideo:{dir:info.outputPath('video-'+name),size}});
    const page=await context.newPage();
    try{
      await signIn(page,'reception',{navigate:false});
      const {orderId}=await motionPair(page);const card=await openCard(page,orderId);
      await card.getByTestId('visit-gallery').evaluate(node=>node.scrollIntoView({block:'start'}));await page.waitForTimeout(500);
      await scene(page,card);await page.waitForTimeout(600);
    }finally{await context.close();}
    await page.video()!.saveAs(motionReport(name));
  };
  await record('gallery-open-close-webkit',async(page,card)=>{
    for(const n of [0,1]){await card.locator('.rs-photo-thumb').nth(n).click();await page.waitForTimeout(900);await page.keyboard.press('Escape');await page.waitForTimeout(800);}
  });
  await record('gallery-turn-4-webkit',async page=>{
    await page.locator('.rs-photo-thumb').first().click();await page.waitForTimeout(700);
    for(let n=0;n<3;n++){await page.keyboard.press('ArrowRight');await page.waitForTimeout(600);}
    for(let n=0;n<3;n++){await page.locator('dialog[open] [data-direction="previous"]').click();await page.waitForTimeout(600);}
    await page.keyboard.press('Escape');
  });
  await record('angle-filter-webkit',async(page,card)=>{
    const select=card.locator('.pp-filters select');
    for(const value of ['sole','side','all']){await select.selectOption(value);await page.waitForTimeout(900);}
  });
  await record('earlier-versions-webkit',async(page,card)=>{
    const box=card.locator('.pp-filters input[type="checkbox"]');
    await box.check();await page.waitForTimeout(1000);await box.uncheck();await page.waitForTimeout(1000);
  });
});
