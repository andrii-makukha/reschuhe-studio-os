import type { NextRequest } from 'next/server';
import { guardedBody,denyGet } from '@/server/processing/http';
import { uploadPhoto } from '@/server/passport/service';
import { photoBuffer,readPhotoBody } from '@/server/passport/upload-body';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const GET=denyGet;
export const POST=(request:NextRequest)=>guardedBody(request,readPhotoBody,(settings,instance,token,{input,request:body})=>
  uploadPhoto(settings,instance,token,input,()=>photoBuffer(body)));
