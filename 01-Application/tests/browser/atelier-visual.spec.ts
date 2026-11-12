import { expect, test } from '@playwright/test';
import { signIn } from '../support/access-browser';
import { german as de } from '../../src/localization/dictionaries/german';
import { russian as ru } from '../../src/localization/dictionaries/russian';

test('actual login and workspace keep the glass cast, still mode, keyboard and narrow layout',async({page},info)=>{
 const external:string[]=[],errors:string[]=[];
 page.on('request',r=>{if(r.url().startsWith('http')&&new URL(r.url()).hostname!=='127.0.0.1')external.push(r.url());});
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto('/login');await expect(page.getByLabel(de.accessLogin,{exact:true})).toBeVisible();
 const scene=page.locator('.atelier-scene'),object=scene.locator('.atelier-glass[data-visible=true] .atelier-object');
 await expect(object.locator(':scope > g')).toHaveCount(30);
 const pose=()=>object.evaluate(el=>getComputedStyle(el).transform);
 const before=await pose();await expect.poll(pose).not.toEqual(before);
 await scene.getByRole('button',{name:de.atelierPause}).click();
 await expect(object).toHaveCSS('animation-play-state','paused');
 await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));const held=await pose();
 await page.waitForTimeout(140);expect(await pose()).toEqual(held);
 await scene.getByRole('button',{name:de.atelierAngle}).focus();await page.keyboard.press('Enter');
 await expect(scene.getByRole('button',{name:de.atelierAngle})).toHaveAttribute('aria-pressed','true');
 await page.getByRole('button',{name:de.russianLanguage,exact:true}).click();
 await page.emulateMedia({reducedMotion:'reduce'});
 expect(await object.evaluate(el=>getComputedStyle(el).animationName)).toBe('none');
 await page.screenshot({path:info.outputPath('login-ru.png'),animations:'disabled'});
 await page.setViewportSize({width:320,height:780});
 await page.evaluate(()=>{document.documentElement.style.fontSize='200%';});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await signIn(page,'processing');await expect(page.locator('.atelier-studio')).toBeVisible();
 await page.goto('/reports');await expect(page.getByRole('heading',{name:de.accessDeniedTitle})).toBeVisible();
 await expect(page.getByTestId('atelier-weeks')).toHaveCount(0);await expect(page.getByRole('button',{name:de.wkPreview})).toHaveCount(0);
 expect(external).toEqual([]);expect(errors).toEqual([]);
});

test('weekly studio dashboard separates the live empty state from the two demo weeks',async({page},info)=>{
 await signIn(page,'management');await page.setViewportSize({width:1350,height:900});
 await page.goto('/reports');await expect(page.getByRole('heading',{name:de.wkLiveTitle})).toBeVisible();
 await expect(page.getByTestId('atelier-weeks')).toHaveCount(0);
 await page.getByRole('button',{name:de.wkPreview}).click();const board=page.getByTestId('atelier-weeks');
 await expect(board).toContainText('21,50');await expect(board).toContainText('12,50');
 await expect(board.locator('.wk-summary')).toContainText('50,71');
 const marker=board.locator('.atelier-marker');
 const clean=board.getByRole('button',{name:new RegExp(de.wkClean)});
 await page.evaluate(()=>document.fonts.ready);
 const frames=await clean.evaluate(async button=>{
   if (!(button instanceof HTMLButtonElement)) throw new Error('Expected a service button');
   const group=button.parentElement!;
   const mark=group.querySelector<HTMLElement>('.atelier-marker')!;
   const top=(el:Element)=>el.getBoundingClientRect().top-group.getBoundingClientRect().top;
   const start=top(mark);
   button.click();
   let intermediate=false,alignedFrames=0;
   const deadline=performance.now()+1000;
   await new Promise<void>(resolve=>{
     function sample(){
       const current=top(mark),target=top(button);
       intermediate ||= current>Math.min(start,target)+1 && current<Math.max(start,target)-1;
       const moving=mark.getAnimations().some(a=>a.playState==='running'||a.pending);
       alignedFrames=!moving&&Math.abs(current-target)<1.1?alignedFrames+1:0;
       if((intermediate&&alignedFrames>=2)||performance.now()>=deadline)resolve();
       else requestAnimationFrame(sample);
     }
     requestAnimationFrame(sample);
   });
   return {intermediate,aligned:alignedFrames>=2};
 });
 expect(frames).toEqual({intermediate:true,aligned:true});
 await expect(marker).toHaveAttribute('data-travel','true');
 await expect(marker).toHaveCSS('transition-duration','0.15s');
 await expect(board.locator('.wk-reason')).toContainText(de.wkCleanReason);
 await expect(board.locator('.wk-detail header')).toContainText('14,57');
 await board.getByRole('button',{name:new RegExp(de.wkTone)}).click();
 await expect(board.locator('.wk-detail header')).toContainText(de.wkNoBase);
 await board.getByRole('button',{name:new RegExp(de.wkCoat)}).click();
 const coating=board.getByRole('button',{name:new RegExp(de.wkCoat)});
 await board.locator('.wk-choices button').evaluateAll(buttons=>{
   for(const i of [1,0,2,1]) (buttons[i] as HTMLButtonElement).click();
 });
 await expect(coating).toHaveAttribute('aria-pressed','true');
 await expect.poll(async()=>Math.abs((await marker.boundingBox())!.y-(await coating.boundingBox())!.y)).toBeLessThan(1.1);
 await page.getByRole('button',{name:de.russianLanguage,exact:true}).click();
 await expect(board.locator('.wk-reason')).toContainText(ru.wkCoatReason);
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.screenshot({path:info.outputPath('reports-ru.png'),fullPage:true,animations:'disabled'});
 await board.getByRole('combobox').selectOption('club');await expect(board.locator('.wk-detail header')).toContainText(ru.wkNoBase);
 await page.setViewportSize({width:320,height:780});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.getByRole('button',{name:ru.demoDisable}).click();await expect(board).toHaveCount(0);await expect(page.getByRole('heading',{name:ru.wkLiveTitle})).toBeVisible();
});
