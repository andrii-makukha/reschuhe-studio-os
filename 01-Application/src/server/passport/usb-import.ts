import 'server-only';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { PHOTO_MAX_BYTES } from '@/passport/photo-contract';
import type { DataSettings } from '../config/data-settings';
import type { Input } from '../processing/lot-request';
import { hasHeicBrand } from './heic';
import { InvalidPhoto } from './photo-image';
import { checkCameraAccess, uploadPhoto,type CameraVisit } from './service';

export class DeviceImportError extends Error {
  constructor(readonly code:'DEVICE_BUSY'|'DEVICE_UNAVAILABLE'|'DEVICE_CANCELLED'|'DEVICE_TIMEOUT'|'CAMERA_NOT_STARTED') {super(code);}
}
type Locale='de'|'ru';
type Picker=(locale:Locale,signal:AbortSignal,visit:CameraVisit)=>Promise<Buffer>;
// Next.js can load separate route bundles for USB import and Continuity Camera.
const mac=globalThis as typeof globalThis & {reSchuhePhotoPickerOpen?:boolean};
function runCamera(program:string,args:string[],signal:AbortSignal,deadline=AbortSignal.timeout(180000)):Promise<Buffer> {
  return new Promise((resolve,reject)=>{
    execFile(path.join(process.cwd(),'.native',program),args,{encoding:'buffer',signal:AbortSignal.any([signal,deadline]),killSignal:'SIGKILL',maxBuffer:PHOTO_MAX_BYTES},(error,stdout)=>{
      if(signal.aborted||error?.code===3)reject(new DeviceImportError('DEVICE_CANCELLED'));
      else if(deadline.aborted)reject(new DeviceImportError('DEVICE_TIMEOUT'));
      else if(error?.code===4)reject(new InvalidPhoto());
      // 5: the camera window could not start (owner report 14.12.2026: this was shown as a photo or "not found" problem).
      else if(error?.code===5)reject(new DeviceImportError('CAMERA_NOT_STARTED'));
      else if(error||!stdout.length)reject(new DeviceImportError('DEVICE_UNAVAILABLE'));
      else resolve(stdout);
    });
  });
}
export function pickUsbOriginal(locale:Locale,signal:AbortSignal,deadline?:AbortSignal) {
  return runCamera('usb-photo',[locale],signal,deadline);
}
const takePhoto:Picker=(locale,signal,visit)=>{
  const labels=locale==='ru'?{before:'До работ',after:'После работ',defect:'Дефект'}:{before:'Vorher',after:'Nachher',defect:'Schaden'};
  return runCamera('ReSchuhe Studio Camera.app/Contents/MacOS/visit-camera',
    [locale,[visit.assetNumber,visit.orderNumber,labels[visit.stage]].join(' · ')],signal);
};

async function receive(settings:DataSettings,instance:string,token:string,input:Input,signal:AbortSignal,source:Picker,heicOnly:boolean) {
  const {locale,...details}=input;
  if(locale!=='de'&&locale!=='ru')throw new InvalidPhoto();
  const language:Locale=locale;
  let ownsPicker=false;
  async function capture(visit:CameraVisit){
    if(signal.aborted)throw new DeviceImportError('DEVICE_CANCELLED');
    if(mac.reSchuhePhotoPickerOpen)throw new DeviceImportError('DEVICE_BUSY');
    mac.reSchuhePhotoPickerOpen=true;
    ownsPicker=true;
    const access = new AbortController();
    const active = AbortSignal.any([signal,access.signal]);
    const monitor = setInterval(()=>{
      try {
        // The native window can outlive the browser screen that opened it.
        checkCameraAccess(settings,instance,token,details.visitId);
      } catch (error) {
        access.abort(error);
      }
    },1000);
    try {
      const bytes=await source(language,active,visit);
      access.signal.throwIfAborted();
      if(signal.aborted)throw new DeviceImportError('DEVICE_CANCELLED');
      if(heicOnly&&!hasHeicBrand(bytes))throw new InvalidPhoto();
      return bytes;
    } catch (error) {
      access.signal.throwIfAborted();
      throw error;
    } finally {
      clearInterval(monitor);
    }
  }
  try {
    return await uploadPhoto(settings,instance,token,details,{signal,capture});
  } finally {
    if(ownsPicker)mac.reSchuhePhotoPickerOpen=false;
  }
}
/** F65: the studio camera for a pair of a draft intake, which has no visit yet; the window names the pair. */
export async function captureIntakeOriginal(locale:Locale,label:string,signal:AbortSignal) {
  if(mac.reSchuhePhotoPickerOpen)throw new DeviceImportError('DEVICE_BUSY');
  mac.reSchuhePhotoPickerOpen=true;
  try {return await runCamera('ReSchuhe Studio Camera.app/Contents/MacOS/visit-camera',[locale,label],signal);}
  finally {mac.reSchuhePhotoPickerOpen=false;}
}
export function importDevicePhoto(settings:DataSettings,instance:string,token:string,input:Input,signal:AbortSignal,pick:Picker=(l,s)=>pickUsbOriginal(l,s)) {
  return receive(settings,instance,token,input,signal,pick,true);
}
export function captureVisitPhoto(settings:DataSettings,instance:string,token:string,input:Input,signal:AbortSignal) {
  return receive(settings,instance,token,input,signal,takePhoto,false);
}
