import { NextResponse, type NextRequest } from 'next/server';
import { guardedPost, denyGet } from '@/server/processing/http';
import { downloadReceptionDocument } from '@/server/reception-documents/service';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const GET=denyGet;
export const POST=(request:NextRequest)=>guardedPost(request,(settings,instance,token,input)=>{
  const {number,pdf}=downloadReceptionDocument(settings,instance,token,input);
  return new NextResponse(new Uint8Array(pdf),{headers:{
    'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="'+number+'.pdf"',
    'Cache-Control':'private, no-store, max-age=0',Pragma:'no-cache',Vary:'Cookie','X-Content-Type-Options':'nosniff',
  }});
});
