import http from 'node:http';
import assert from 'node:assert/strict';
import { chromium, webkit } from '@playwright/test';
const server=http.createServer((request,response)=>{
  if(request.url==='/set') response.setHeader('Set-Cookie',['rs-probe-secure=yes; HttpOnly; SameSite=Strict; Secure; Path=/','rs-probe-plain=yes; HttpOnly; SameSite=Strict; Path=/']);
  response.end(JSON.stringify({secure:(request.headers.cookie??'').includes('rs-probe-secure='),plain:(request.headers.cookie??'').includes('rs-probe-plain=')}));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
try {
  for(const [name,type] of [['chromium',chromium],['webkit',webkit]]){
    const browser=await type.launch({headless:true});
    try {
      const page=await browser.newPage(),origin=`http://127.0.0.1:${server.address().port}`;
      await page.goto(origin+'/set');const response=await page.goto(origin+'/read');
      const result=JSON.parse(await response.text());assert.equal(result.secure,true);assert.equal(result.plain,true);
      assert.equal(await page.evaluate(()=>globalThis.document.cookie),'');
      console.log(`PASS ${name}: Secure+HttpOnly+SameSite=Strict cookie stored and sent over http://127.0.0.1; hidden from document.cookie`);
    } finally { await browser.close(); }
  }
} finally { await new Promise(resolve=>server.close(resolve)); }
