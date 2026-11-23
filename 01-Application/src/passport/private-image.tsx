"use client";
import { useEffect,useState } from 'react';
import { Button } from '@/components/ui/controls';
import { useLocalization } from '@/localization/localization-provider';
import type { VisitPhoto } from './photo-contract';
import type { PhotoRequest } from './photo-client';

const stageKey={before:'ppBefore',defect:'ppDefect',after:'ppAfter'} as const;
const angleKey={overall:'ppOverall',side:'ppSide',sole:'ppSole',detail:'ppDetail'} as const;
export function PrivateImage({photo,visit,request,full=false}:{photo:Pick<VisitPhoto,'id'|'caption'|'stage'|'angle'>;visit:string;request:PhotoRequest;full?:boolean}) {
  const {messages:m}=useLocalization();
  const [url,setUrl]=useState(''),[failed,setFailed]=useState(false),[attempt,setAttempt]=useState(0);
  useEffect(()=>{
    const c=new AbortController();let local='';
    void request('photo',{visitId:visit,photoId:photo.id,variant:full?'display':'thumb'},c.signal).then(r=>r.blob()).then(blob=>{
      if(c.signal.aborted)return;
      local=URL.createObjectURL(blob);setUrl(local);setFailed(false);
    }).catch(()=>{if(!c.signal.aborted)setFailed(true);});
    return ()=>{c.abort();if(local)URL.revokeObjectURL(local);};
  },[photo.id,visit,full,request,attempt]);
  if(failed)return <span className="pp-missing" role="status">{m.ppFileUnavailable}<Button variant="ghost" onClick={()=>setAttempt(n=>n+1)}>{m.retry}</Button></span>;
  // Private object URLs are short-lived and never sent to Next's image optimizer.
  return url?<img className={full?'pp-full':'pp-thumb'} src={url} alt={photo.caption||m[stageKey[photo.stage]]+' · '+m[angleKey[photo.angle]]}/>:<span className="pp-image-wait" role="status">{m.stateLoading}</span>;
}
