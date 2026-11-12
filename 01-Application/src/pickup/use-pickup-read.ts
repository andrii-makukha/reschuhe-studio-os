"use client";
import { useEffect, useState } from 'react';
import { useResponsibility } from '@/processing/responsibility-provider';

export function usePickupRead<T>(input:Record<string,string>|null, options:{poll?:boolean; nonce?:number; delay?:number}={}) {
  const {read,revision}=useResponsibility();
  const query=input?JSON.stringify(input):null;
  const key=JSON.stringify([query,options.nonce??0]);
  const [state,setState]=useState<{key:string;value:T|null;error:string|null}|null>(null);
  const {poll=false,delay=0}=options;
  useEffect(()=>{
    if(!query)return;
    const abort=new AbortController();
    let busy=false;
    async function refresh(){
      if(busy||abort.signal.aborted||document.hidden)return;
      busy=true;
      try {
        const value=await read<T>(JSON.parse(query!),abort.signal);
        if(!abort.signal.aborted)setState({key,value,error:null});
      }catch(error){
        if(!abort.signal.aborted)setState({key,value:null,error:error instanceof Error?error.message:'READ_FAILED'});
      }finally{busy=false;}
    }
    const start=window.setTimeout(refresh,delay);
    const timer=poll?window.setInterval(refresh,5000):undefined;
    window.addEventListener('focus',refresh);
    document.addEventListener('visibilitychange',refresh);
    return ()=>{
      abort.abort();window.clearTimeout(start);window.clearInterval(timer);
      window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);
    };
  },[query,key,revision,read,poll,delay]);
  return query&&state?.key===key?state:{value:null,error:null};
}
