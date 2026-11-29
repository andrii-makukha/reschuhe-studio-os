import 'server-only';
import {execFile,spawnSync} from 'node:child_process';
import path from 'node:path';
import nodemailer from 'nodemailer';
import type {CustomerKind} from '@/customer-workspace/customer-contract';
import {singleMailbox,type SenderDirectory,type SenderProfile} from '@/document-mail/contract';
import {readAccessEnvironment} from '../config/data-environment';
import type {DataSettings} from '../config/data-settings';
import {fail} from '../processing/lot-request';

interface Credential {profile:SenderProfile; password:string}
type Slot = CustomerKind|'legacy';
// Test recipients are confined to the isolated dataset, including its background mail worker.
const runtime=globalThis as typeof globalThis&{rsTestSenders?:Map<string,Credential>};
const testSenders=runtime.rsTestSenders??=new Map<string,Credential>();
function testKey(datasetId:string,slot:Slot) {
  return slot==='legacy'?datasetId:datasetId+'/'+slot;
}
function keychain(settings:DataSettings,operation:'profile'|'read',datasetId:string,slot:Slot):Promise<string> {
  return new Promise((resolve,reject)=>{
    const child=execFile(path.join(settings.applicationRoot,'.native','studio-mailbox'),[operation,datasetId,slot],
      {encoding:'utf8',timeout:20000,maxBuffer:8192},(error,out)=>{
        if(error)reject(Object.assign(new Error('MAIL_CONFIG_INVALID'),{code:'MAIL_CONFIG_INVALID'}));
        else resolve(out);
      });
    child.stdin?.on('error',()=>{/* execFile reports the process outcome. */});
    child.stdin?.end();
  });
}
export async function senderProfile(settings:DataSettings,slot:Slot):Promise<SenderProfile|null> {
  const {datasetId,environment}=readAccessEnvironment(settings);
  if(environment==='test')return testSenders.get(testKey(datasetId,slot))?.profile??null;
  const value=JSON.parse(await keychain(settings,'profile',datasetId,slot)) as {profile:SenderProfile}|null;
  return value?.profile??null;
}
export async function senderDirectory(settings:DataSettings):Promise<SenderDirectory> {
  const [B2C,B2B,legacy]=await Promise.all([senderProfile(settings,'B2C'),senderProfile(settings,'B2B'),senderProfile(settings,'legacy')]);
  return {B2C,B2B,legacy:legacy?.address??null};
}

type Change = {operation:'save';credential:Credential;previous:string|null}|{operation:'assign';address:string};

// The caller holds a short, authenticated SQLite write transaction across the final
// comparison and Keychain mutation. Concurrent Studio processes use the same lock.
export function commitSender(settings:DataSettings,channel:CustomerKind,change:Change):SenderProfile {
  const {datasetId,environment}=readAccessEnvironment(settings);
  function native(operation:'profile'|'save'|'assign',slot:Slot,credential?:Credential) {
    const result=spawnSync(path.join(settings.applicationRoot,'.native','studio-mailbox'),[operation,datasetId,slot],{
      encoding:'utf8',timeout:12000,maxBuffer:8192,input:credential?JSON.stringify(credential):undefined,stdio:'pipe'
    });
    if(result.status!==0)return fail('MAIL_CONFIG_INVALID');
    return result.stdout;
  }
  function profile(slot:Slot):SenderProfile|null {
    if(environment==='test')return testSenders.get(testKey(datasetId,slot))?.profile??null;
    return (JSON.parse(native('profile',slot)) as {profile:SenderProfile}|null)?.profile??null;
  }
  const other=profile(channel==='B2C'?'B2B':'B2C');
  const address=change.operation==='save'?change.credential.profile.address:change.address;
  if(other?.address.toLowerCase()===address.toLowerCase())return fail('MAIL_ADDRESS_IN_USE');
  const current=profile(channel);
  if(change.operation==='save'){
    if((current?.address??null)!==change.previous)return fail('CONFLICT');
    if(environment==='test')testSenders.set(testKey(datasetId,channel),change.credential);
    else native('save',channel,change.credential);
    return change.credential.profile;
  }
  const legacy=profile('legacy');
  if(current||!legacy||legacy.address!==address)return fail('CONFLICT');
  if(environment==='test'){
    testSenders.set(testKey(datasetId,channel),testSenders.get(datasetId)!);
    testSenders.delete(datasetId);
  }else native('assign',channel);
  return legacy;
}
export function validateSender(settings:DataSettings,input:Record<string,unknown>):Credential {
  const {address,host,port,username,password}=input;
  const test=readAccessEnvironment(settings).environment==='test';
  if(!singleMailbox(address)||typeof host!=='string'||host.length>253||typeof port!=='number'||!Number.isInteger(port)||
    typeof username!=='string'||!username.trim()||username.length>254||/[\p{C}]/u.test(username)||
    typeof password!=='string'||!password||password.length>1024||/[\r\n\0]/.test(password))return fail('INVALID_INPUT');
  if(test){
    if(host!=='127.0.0.1'||port<1024||port>65535)return fail('INVALID_INPUT');
  }else if(![465,587].includes(port)||! /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(host)){
    return fail('INVALID_INPUT');
  }
  return {profile:{address,host,port,username},password};
}
export function transport(credential:Credential) {
  const {host,port,username}=credential.profile;
  return nodemailer.createTransport({
    host,port,secure:port!==587,requireTLS:true,name:'studio.reschuhe.de',
    tls:{minVersion:'TLSv1.2',rejectUnauthorized:true},
    auth:{user:username,pass:credential.password},disableFileAccess:true,disableUrlAccess:true,
    connectionTimeout:10000,greetingTimeout:10000,socketTimeout:25000,logger:false,debug:false,
  });
}
export async function sendingMailbox(settings:DataSettings,channel:CustomerKind):Promise<Credential> {
  const {datasetId,environment}=readAccessEnvironment(settings);
  const value=environment==='test'?testSenders.get(testKey(datasetId,channel)):JSON.parse(await keychain(settings,'read',datasetId,channel)) as Credential|null;
  return value??fail('MAIL_UNCONFIGURED');
}
export function failedStatus(error:unknown):'failed'|'unknown' {
  // An explicit SMTP rejection is conclusive. A lost connection may follow DATA acceptance.
  const e=error as {code?:string;responseCode?:number}|null;
  return e && ((e.responseCode!==undefined&&e.responseCode>=400&&e.responseCode<600)||
    e.code==='EAUTH'||e.code==='EDNS'||e.code==='EENVELOPE'||e.code==='ETLS')?'failed':'unknown';
}
