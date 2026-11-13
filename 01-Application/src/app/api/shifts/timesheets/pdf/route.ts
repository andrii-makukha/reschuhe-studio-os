import { NextResponse, type NextRequest } from 'next/server';
import { guardedPost, denyGet } from '@/server/processing/http';
import { timesheetDownload } from '@/server/shifts/timesheet-service';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export const GET=denyGet;
export const POST=(request:NextRequest)=>guardedPost(request,async(settings,instance,token,input)=>{
  const {bytes,filename}=await timesheetDownload(settings,instance,token,input);
  return new NextResponse(new Uint8Array(bytes),{headers:{
    'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="'+filename+'"',
    'Cache-Control':'private, no-store, max-age=0',Pragma:'no-cache',Vary:'Cookie','X-Content-Type-Options':'nosniff',
  }});
});
