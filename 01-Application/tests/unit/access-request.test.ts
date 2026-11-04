import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { assertAccessRequest, readAccessBody, assertBodyKeys, loginChallenge, assertLoginCsrf, getAccessRuntime, safeReturnPath, MAX_ACCESS_BODY_BYTES } from '../../src/server/staff-access-http/request-guards';
const origin='http://127.0.0.1:4318';
const launch={origin,instanceId:'11111111-1111-4111-8111-111111111111'};
function request(headers: Record<string,string> = {}, body='{}') {
  return new Request(origin+'/api/staff-access/login',{method:'POST',headers:{host:'127.0.0.1:4318',origin,'sec-fetch-site':'same-origin','content-type':'application/json',...headers},body});
}
describe('staff access HTTP guards',()=>{
  it('accepts only the exact launched host and explicit mutation Origin',()=>{
    expect(()=>assertAccessRequest(request(),origin,true)).not.toThrow();
    const nextRequest=new NextRequest(origin+'/api/staff-access/session',{headers:{host:'127.0.0.1:4318'}});
    expect(nextRequest.url).toContain('localhost:4318');
    expect(()=>assertAccessRequest(nextRequest,origin,false)).not.toThrow();
    nextRequest.headers.set('host','localhost:4318');
    expect(()=>assertAccessRequest(nextRequest,origin,false)).toThrow();
    for(const headers of ([{origin:'null'},{origin:'http://127.0.0.1:4317'},{host:'127.0.0.1:4317'},{'sec-fetch-site':'cross-site'},{'x-forwarded-host':'evil.example'}] as Record<string,string>[])) expect(()=>assertAccessRequest(request(headers),origin,true)).toThrow();
    const missing=request();missing.headers.delete('origin');expect(()=>assertAccessRequest(missing,origin,true)).toThrow();
    missing.headers.set('x-internal-request','true');expect(()=>assertAccessRequest(missing,origin,true)).toThrow();
  });
  it('does not require Origin for safe local navigation but refuses cross-site API reads',()=>{
    const read=new Request(origin+'/api/staff-access/session',{headers:{host:'127.0.0.1:4318'}});
    expect(()=>assertAccessRequest(read,origin,false)).not.toThrow();
    read.headers.set('sec-fetch-site','cross-site');expect(()=>assertAccessRequest(read,origin,false)).toThrow();
  });
  it('binds the anonymous login CSRF challenge to cookie and runtime instance',()=>{
    const challenge=loginChallenge(undefined,launch);
    expect(challenge.nonce).toHaveLength(43);expect(challenge.token).not.toBe(challenge.nonce);
    expect(()=>assertLoginCsrf(challenge.token,challenge.nonce,launch)).not.toThrow();
    expect(()=>assertLoginCsrf(challenge.token,challenge.nonce,{...launch,instanceId:'22222222-2222-4222-8222-222222222222'})).toThrow();
    expect(()=>assertLoginCsrf('invalid',challenge.nonce,launch)).toThrow();
    expect(()=>assertLoginCsrf(challenge.token,undefined,launch)).toThrow();
  });
  it('limits declared and actual streamed bytes before JSON parsing',async()=>{
    await expect(readAccessBody(request({'content-length':String(MAX_ACCESS_BODY_BYTES+1)}))).rejects.toMatchObject({status:413});
    const stream=new ReadableStream<Uint8Array>({start(controller){controller.enqueue(new Uint8Array(MAX_ACCESS_BODY_BYTES));controller.enqueue(new Uint8Array(1));controller.close();}});
    const options:RequestInit & {duplex:'half'}={method:'POST',headers:{'content-type':'application/json'},body:stream,duplex:'half'};
    await expect(readAccessBody(new Request(origin,options))).rejects.toMatchObject({status:413});
    await expect(readAccessBody(request({'content-type':'text/plain'}))).rejects.toMatchObject({status:415});
    await expect(readAccessBody(request({'content-encoding':'gzip'}))).rejects.toMatchObject({status:415});
  });
  it('rejects arrays, malformed UTF8/JSON and unsolicited authority fields',async()=>{
    await expect(readAccessBody(request({},'[]'))).rejects.toBeDefined();
    await expect(readAccessBody(request({},'{'))).rejects.toBeDefined();
    expect(()=>assertBodyKeys({login:'x',actorId:'forged'},['login'])).toThrow();
    expect(await readAccessBody(request({},'{"login":"x"}'))).toEqual({login:'x'});
  });
  it('never accepts a redirect destination or unconfigured non-loopback runtime',()=>{
    expect(safeReturnPath('/orders/demo-order-001')).toBe('/orders/demo-order-001');
    for(const value of ['https://evil.example','//evil.example','/login','/orders?next=https://evil.example','/orders/../login']) expect(safeReturnPath(value)).toBe('/operations');
    expect(()=>getAccessRuntime({RS_LOCAL_ORIGIN:'http://0.0.0.0:4318',RS_RUNTIME_INSTANCE:launch.instanceId})).toThrow();
    expect(()=>getAccessRuntime({})).toThrow();
  });
});
