import 'server-only';
import {execFile} from 'node:child_process';
import path from 'node:path';
import nodemailer from 'nodemailer';
import {singleMailbox,type SenderProfile} from '@/document-mail/contract';
import {readAccessEnvironment} from '../config/data-environment';
import type {DataSettings} from '../config/data-settings';
import {fail} from '../processing/lot-request';

interface Credential {profile:SenderProfile; password:string}
// Test recipients are confined to the isolated dataset, including its background mail worker.
const runtime=globalThis as typeof globalThis&{rsTestSenders?:Map<string,Credential>};
const testSenders=runtime.rsTestSenders??=new Map<string,Credential>();
function keychain(settings:DataSettings,operation:'profile'|'read'|'save',datasetId:string,body?:Credential):Promise<string> {
  return new Promise((resolve,reject)=>{
    const child=execFile(path.join(settings.applicationRoot,'.native','studio-mailbox'),[operation,datasetId],
      {encoding:'utf8',timeout:20000,maxBuffer:8192},(error,out)=>{
        if(error)reject(Object.assign(new Error('MAIL_CONFIG_INVALID'),{code:'MAIL_CONFIG_INVALID'}));
        else resolve(out);
      });
    child.stdin?.on('error',()=>{/* execFile reports the process outcome. */});
    child.stdin?.end(body?JSON.stringify(body):undefined);
  });
}
export async function senderProfile(settings:DataSettings):Promise<SenderProfile|null> {
  const {datasetId,environment}=readAccessEnvironment(settings);
  if(environment==='test')return testSenders.get(datasetId)?.profile??null;
  const value=JSON.parse(await keychain(settings,'profile',datasetId)) as {profile:SenderProfile}|null;
  return value?.profile??null;
}
export async function storeSender(settings:DataSettings,credential:Credential) {
  const {datasetId,environment}=readAccessEnvironment(settings);
  if(environment==='test'){testSenders.set(datasetId,credential);return;}
  await keychain(settings,'save',datasetId,credential);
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
export async function sendingMailbox(settings:DataSettings):Promise<Credential> {
  const {datasetId,environment}=readAccessEnvironment(settings);
  const value=environment==='test'?testSenders.get(datasetId):JSON.parse(await keychain(settings,'read',datasetId)) as Credential|null;
  return value??fail('MAIL_UNCONFIGURED');
}
export function failedStatus(error:unknown):'failed'|'unknown' {
  // An explicit SMTP rejection is conclusive. A lost connection may follow DATA acceptance.
  const e=error as {code?:string;responseCode?:number}|null;
  return e && ((e.responseCode!==undefined&&e.responseCode>=400&&e.responseCode<600)||
    e.code==='EAUTH'||e.code==='EDNS'||e.code==='EENVELOPE'||e.code==='ETLS')?'failed':'unknown';
}
