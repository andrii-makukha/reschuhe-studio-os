import { spawn } from 'node:child_process';
import type { DataSettings } from '../../src/server/config/data-settings';
import type { ProcessingCommand } from '../../src/processing/queue-contract';
import type { PickupCommand } from '../../src/pickup/pickup-contract';
type Call={token:string;input:ProcessingCommand|PickupCommand};
// Each contender imports the real service before signalling ready. Both start behind one IPC barrier.
export async function concurrentProcessing(settings:DataSettings,runtime:string,now:number,calls:Call[]){
 const program=`import {processingAction} from './src/server/processing/responsibility.ts';
 process.once('message', d=>{let result;try{result={ok:true,data:processingAction(d.settings,d.runtime,d.token,d.input,d.now)}}catch(e){result={ok:false,code:e.code}}process.send(result,()=>process.disconnect());});process.send('ready');`;
 const children=calls.map(()=>spawn(process.execPath,['--conditions=react-server','--import','tsx','--input-type=module','-e',program],{stdio:['ignore','ignore','ignore','ipc']}));
 function next(index:number){const p=children[index]!;return new Promise<unknown>((resolve,reject)=>{
  const finish=(value:unknown)=>{cleanup();resolve(value);},exit=()=>{cleanup();reject(Error('Contender stopped early'));};
  const cleanup=()=>{p.off('message',finish);p.off('exit',exit);p.off('error',exit);};p.once('message',finish);p.once('exit',exit);p.once('error',exit);
 });}
 try{
  const ready=await Promise.all(children.map((_,i)=>next(i)));if(ready.some(v=>v!=='ready'))throw Error('Missing barrier');
  const results=Promise.all(children.map((_,i)=>next(i)));children.forEach((p,i)=>p.send({settings,runtime,now,...calls[i]}));
  return await results as {ok:boolean;code?:string}[];
 }finally{for(const p of children)p.kill();}
}
