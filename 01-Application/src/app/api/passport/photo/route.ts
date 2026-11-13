import { NextResponse,type NextRequest } from 'next/server';
import { guardedPost,denyGet } from '@/server/processing/http';
import { photoBytes } from '@/server/passport/service';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const GET=denyGet;
export const POST=(request:NextRequest)=>guardedPost(request,(settings,instance,token,input)=>{
  const photo=photoBytes(settings,instance,token,input);
  return new NextResponse(new Uint8Array(photo.bytes),{headers:{
    'Content-Type':'image/'+photo.format,'Content-Disposition':(input.variant==='original'?'attachment':'inline')+'; filename="'+photo.filename+'"',
    'Cache-Control':'private, no-store, max-age=0',Pragma:'no-cache',Vary:'Cookie','X-Content-Type-Options':'nosniff',
    'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'",'Cross-Origin-Resource-Policy':'same-origin',
  }});
});
