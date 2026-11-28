import {after,type NextRequest} from 'next/server';
import { guardedPost, denyGet } from '@/server/processing/http';
import {drainPickupMail} from '@/server/document-mail/pickup-delivery';
import { processingAction } from '@/server/processing/responsibility';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export const GET=denyGet;
export const POST=(request:NextRequest)=>guardedPost(request,(settings,instance,token,input)=>{
  const receipt=processingAction(settings,instance,token,input);
  if(input.action==='qc-pass')after(()=>drainPickupMail(settings,instance));
  return receipt;
},12);
