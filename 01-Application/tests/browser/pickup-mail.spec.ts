import {expect,test,type Page} from '@playwright/test';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {readdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import type {MailView} from '../../src/document-mail/contract';
import {mailText} from '../../src/document-mail/text';
import {accessOrigin,sessionState,signIn} from '../support/access-browser';
import {agree,data,post,price,registered,service,tax} from '../support/pricing-browser';
import {act,markReady,readBoard,readQueue} from '../support/pickup-browser';
import {openRestoredAtelier,takeAtelierBackup} from '../support/restored-atelier';

async function api(page:Page,body:Record<string,unknown>,origin=accessOrigin) {
  const {session}=await sessionState(page.request,origin);
  return page.request.post(origin+'/api/document-mail',{headers:{Origin:origin,'X-CSRF-Token':session!.csrfToken},data:body});
}
const view=(p:Page,id:string,origin=accessOrigin)=>api(p,{action:'view',orderId:id},origin).then(r=>data<MailView>(r));
const inbox=async()=>(await readdir(process.env.RS_DATA_ROOT!)).filter(f=>f.endsWith('.eml'));
const from='clubs@example.invalid';
const m=mailText.ru;
const msg=(name:string)=>JSON.parse(execFileSync('/usr/bin/python3',['tests/support/read-test-message.py',path.join(process.env.RS_DATA_ROOT!,name)],{encoding:'utf8'})) as {from:string;to:string[];subject:string;text:string;html:string;attachments:unknown[]};
test('22 of 30 await rework without email; final QC sends one bilingual pickup notice for the actual remaining goods',async({page,browser},info)=>{
  test.setTimeout(170000);
  const manager=await browser.newPage({baseURL:accessOrigin}),worker=await browser.newPage({baseURL:accessOrigin});
  const cases:{language:string;order:string;ready:number;issued:number;history:string}[]=[];
  try{
    await signIn(manager,'management',{navigate:false});await signIn(worker,'processing',{navigate:false});await signIn(page,'reception');
    await page.getByRole('button',{name:'Русский',exact:true}).click();
    await data(await api(manager,{action:'save-sender',channel:'B2B',previous:null,address:from,host:'127.0.0.1',port:Number(process.env.RS_TEST_MAIL_PORT),
      username:'test-business',password:'business-test-only'}));
    const svc=await service(manager,{nameDe:'Schutz',nameRu:'Защита'}),rule=await tax(manager);
    const rate=await price(manager,svc.receipt.entityId,rule.receipt.entityId,{kind:'B2B'});
    for(const [language,earlyPickup] of [['de',false],['ru',false],['de',true],['ru',true]] as const){
      const scenario=language+'-'+(earlyPickup?'remaining':'full');
      const email='club-'+scenario+'@example.invalid',recipientName='TEST Schuhclub '+scenario;
      const {intake,c}=await registered(page,'B2B',[{mode:'group',quantity:30,category:'Lederschuhe'}]);
      const id=intake.id,rs=intake.number!,before=await inbox();
      await data(await post(page,'customer-workspace','update-organization',{commandId:randomUUID(),id:c.accountId,expectedVersion:c.version,displayName:recipientName,email}));
      await agree(manager,intake,svc.receipt.entityId,rate.entityId);
      const root=(await readQueue(manager,rs)).lots[0]!;
      await data(await act(manager,{action:'split',lotId:root.id,commandId:randomUUID(),expectedVersion:0,first:22,second:8}));
      const lots=(await readQueue(manager,rs)).lots,large=lots.find(l=>l.quantity===22)!,small=lots.find(l=>l.quantity===8)!;
      await markReady(manager,worker,rs,large);
      const line=small.services[0]!.lineId;
      await data(await act(worker,{action:'claim',lotId:small.id,expectedVersion:0,commandId:randomUUID()}));
      const work=async(version:number)=>{for(const [i,action] of ['start','finish'].entries())await data(await act(worker,{
        action,lotId:small.id,lineId:line,expectedVersion:version+i,assignmentVersion:1,commandId:randomUUID()}));};
      const qc=async(action:string,p:Page,detail?:Record<string,unknown>)=>{
        const lot=(await readQueue(manager,rs)).lots.find(l=>l.id===small.id)!;
        const input={action,lotId:small.id,expectedVersion:lot.quality.version,assignmentVersion:lot.version,
          scopeKey:lot.quality.scopeKey,commandId:randomUUID(),...(detail?{detail}:{})};
        await data(await act(p,input));return input;
      };
      await work(0);await qc('qc-submit',worker);
      await qc('qc-return',manager,{lines:[line],reason:'TEST Schutz lückenhaft',instruction:'TEST Schutz nacharbeiten'});
      await page.goto('/orders/'+id);await page.getByRole('link',{name:m.pickup,exact:true}).click();
      const panel=page.getByTestId('order-mail'),editor=panel.getByTestId('pickup-notification');
      const counts=editor.locator('dl dd');
      await expect(counts).toHaveText(['22','8','0','30']);
      await expect(editor).toContainText(m.waitAll);await expect(editor.getByRole('button',{name:m.sendPickup})).toHaveCount(0);
      await expect(panel.getByRole('region',{name:m.history})).toContainText(m.empty);
      if(language==='ru'){
        await editor.getByLabel(m.language).selectOption('ru');
        await editor.getByRole('button',{name:m.savePickup}).click();await expect(editor).toContainText(m.savedPickup);
      }
      const partial=await view(page,id);
      const stale={action:'send-pickup',orderId:id,recipient:email,name:recipientName,locale:language,sender:from,snapshot:partial.readiness!.snapshot,previous:null,commandId:randomUUID()};
      expect((await api(page,stale)).status()).toBe(409);expect((await api(worker,{action:'view',orderId:id})).status()).toBe(403);
      expect((await inbox()).sort()).toEqual([...before].sort());await editor.screenshot({path:info.outputPath('partial-'+scenario+'.png')});
      if(earlyPickup){
        const big=(await readBoard(page,id)).lots.find(l=>l.quantity===22)!;
        await data(await act(page,{action:'pickup-issue',orderId:id,tag:big.tag,expectedVersion:big.placementVersion,
          qualityVersion:big.qualityVersion,verified:true,recipient:recipientName,commandId:randomUUID()}));
      }
      await work(2);await qc('qc-submit',worker);expect((await inbox()).sort()).toEqual([...before].sort());
      const final=await qc('qc-pass',manager);
      // Two subsequent deliveries of the very same final QC event cannot send another invitation.
      const replays=await Promise.all([act(manager,final),act(manager,final)]);
      expect(replays.map(r=>r.status())).toEqual([200,200]);
      await expect.poll(async()=>(await view(page,id)).history.map(item=>item.status)).toEqual(['accepted']);
      expect((await api(page,stale)).status()).toBe(409);
      const files=(await inbox()).filter(f=>!before.includes(f));expect(files).toHaveLength(1);
      const letter=msg(files[0]!);
      expect(letter.from).toBe(from);expect(letter.to).toEqual([email]);expect(letter.attachments).toEqual([]);
      expect(letter.html).toContain('lang="'+language+'"');expect(letter.html).toContain('ReSchuhe Studio');
      const quantity=earlyPickup?8:30,issued=30-quantity;
      const invitation=language==='de'?'Sie können jetzt '+quantity+' Paare bei uns im Studio abholen.':'Теперь в студии можно забрать '+quantity+' пар.';
      for(const body of [letter.text,letter.html]){
        expect(body).toContain(invitation);if(issued){expect(body).toContain(language==='de'?'Bereits abgeholt haben Sie 22 Paare.':'Ранее вы уже забрали 22 пары.');expect(body).not.toMatch(/30 (?:пар|Paare)/);}
        expect(body).not.toContain('lückenhaft');expect(body).not.toContain('nacharbeiten');
      }
      await page.reload();await page.getByRole('link',{name:m.pickup,exact:true}).click();
      const history=panel.getByRole('region',{name:m.history});
      await expect(history.getByRole('article')).toHaveCount(1);
      for(const s of [letter.subject,email,m.accepted,language.toUpperCase(),m.available+' '+quantity,m.issued+' '+issued])await expect(history).toContainText(s);
      await expect(editor).toContainText(m.alreadySent);
      await history.getByText(m.savedText,{exact:true}).click();
      const archived=history.locator('details p');
      await expect(archived).toContainText(invitation);
      expect((await archived.innerText()).trim()).toBe(letter.text.replaceAll('\r\n','\n').trim());
      await history.screenshot({path:info.outputPath('history-'+scenario+'.png')});
      const after=await view(page,id);
      expect((await api(page,{...stale,snapshot:after.readiness!.snapshot,previous:after.history[0]!.id,commandId:randomUUID()})).status()).toBe(409);
      expect((await inbox()).filter(f=>!before.includes(f))).toHaveLength(1);
      cases.push({language,order:rs,ready:quantity,issued,history:after.history[0]!.status});
      if(issued&&language==='ru'){
        const restored=await openRestoredAtelier(browser,takeAtelierBackup());
        try{const p=await restored.page();await restored.login(p,'reception');
          expect((await view(p,id,restored.origin)).history).toEqual(after.history);
        }finally{await restored.close();}
      }
    }
    await writeFile(info.outputPath('verified.json'),JSON.stringify({browser:info.project.name,version:browser.version(),cases},null,2));
  }finally{await worker.close();await manager.close();}
});

test('a corrected address and a refused handoff require reception to retry; only the confirmed recipient gets one message',async({page,browser},info)=>{
  test.setTimeout(90000);
  const manager=await browser.newPage({baseURL:accessOrigin}),worker=await browser.newPage({baseURL:accessOrigin});
  const finalAddress='correct@example.invalid',before=await inbox();
  try{
    await signIn(manager,'management',{navigate:false});await signIn(worker,'processing',{navigate:false});await signIn(page,'reception');
    await page.getByRole('button',{name:'Русский',exact:true}).click();
    await data(await api(manager,{action:'save-sender',channel:'B2C',previous:null,address:'private@example.invalid',host:'127.0.0.1',port:Number(process.env.RS_TEST_MAIL_PORT),
      username:'test-private',password:'private-test-only'}));
    const {intake,c}=await registered(page,'B2C',[{category:'Sneaker'}]),id=intake.id;
    const first=await data<{version:number}>(await post(page,'customer-workspace','update-private',{
      commandId:randomUUID(),id:c.accountId,expectedVersion:c.version,displayName:'TEST Lea',email:'former@example.invalid'}));
    const svc=await service(manager),rule=await tax(manager),rate=await price(manager,svc.receipt.entityId,rule.receipt.entityId);
    await agree(manager,intake,svc.receipt.entityId,rate.entityId);
    await data(await api(page,{action:'save-pickup',orderId:id,recipient:'former@example.invalid',locale:'ru',version:0}));
    await data(await post(page,'customer-workspace','update-private',{commandId:randomUUID(),id:c.accountId,expectedVersion:first.version,email:finalAddress}));
    const lot=(await readQueue(manager,intake.number!)).lots[0]!;
    await markReady(manager,worker,intake.number!,lot);
    await page.goto('/orders/'+id);await page.getByRole('link',{name:m.pickup,exact:true}).click();
    const panel=page.getByTestId('order-mail'),editor=panel.getByTestId('pickup-notification');
    const button=editor.getByRole('button',{name:m.sendPickup});
    await expect(button).toBeDisabled();await expect(editor.getByLabel(m.recipient)).toHaveValue('');
    await expect(panel.getByRole('region',{name:m.history})).toContainText(m.empty);
    expect((await inbox()).sort()).toEqual([...before].sort());
    await editor.getByLabel(m.recipient).selectOption(finalAddress);
    await expect(editor.getByRole('article',{name:m.preview})).toContainText('можно забрать 1 пару');
    await writeFile(path.join(process.env.RS_DATA_ROOT!,'mail-mode'),'reject');
    await button.click();await expect(panel.getByRole('region',{name:m.history})).toContainText(m.failed);
    await writeFile(path.join(process.env.RS_DATA_ROOT!,'mail-mode'),'accept');
    await button.click();await expect(panel.getByRole('region',{name:m.history})).toContainText(m.accepted);
    await page.reload();await page.getByRole('link',{name:m.pickup,exact:true}).click();
    const state=await view(page,id);expect(state.history.map(e=>e.status)).toEqual(['accepted','failed']);
    await expect(panel.getByRole('region',{name:m.history}).getByRole('article')).toHaveCount(2);
    const files=(await inbox()).filter(f=>!before.includes(f));expect(files).toHaveLength(1);expect(msg(files[0]!).from).toBe('private@example.invalid');expect(msg(files[0]!).to).toEqual([finalAddress]);
    await writeFile(info.outputPath('recipient-retry.json'),JSON.stringify({language:'ru',wrongRecipientMessages:0,
      acceptedMessages:files.length,attempts:state.history.map(r=>r.status)}));
  }finally{await writeFile(path.join(process.env.RS_DATA_ROOT!,'mail-mode'),'accept');await manager.close();await worker.close();}
});
