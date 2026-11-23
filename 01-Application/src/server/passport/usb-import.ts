import 'server-only';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { PHOTO_MAX_BYTES } from '@/passport/photo-contract';
import type { DataSettings } from '../config/data-settings';
import type { Input } from '../processing/lot-request';
import { hasHeicBrand } from './heic';
import { InvalidPhoto } from './photo-image';
import { uploadPhoto } from './service';

export class DeviceImportError extends Error {
  constructor(readonly code: 'DEVICE_BUSY' | 'DEVICE_UNAVAILABLE' | 'DEVICE_CANCELLED' | 'DEVICE_TIMEOUT') { super(code); }
}
type Picker = (locale:'de'|'ru',signal:AbortSignal)=>Promise<Buffer>;
let pickerOpen = false;
export function pickUsbOriginal(locale:'de'|'ru', signal:AbortSignal, deadline=AbortSignal.timeout(180000)):Promise<Buffer> {
  const program = path.join(process.cwd(),'.native','usb-photo');
  return new Promise((resolve,reject)=>{
    execFile(program,[locale],{encoding:'buffer',signal:AbortSignal.any([signal,deadline]),killSignal:'SIGKILL',maxBuffer:PHOTO_MAX_BYTES},(error,stdout)=>{
      if (signal.aborted || error?.code===3) reject(new DeviceImportError('DEVICE_CANCELLED'));
      else if (deadline.aborted) reject(new DeviceImportError('DEVICE_TIMEOUT'));
      else if (error || !stdout.length) reject(new DeviceImportError('DEVICE_UNAVAILABLE'));
      else resolve(stdout);
    });
  });
}

// The source callback runs only after write-scope validation. uploadPhoto rechecks the assignment after selection.
export function importDevicePhoto(settings:DataSettings,instance:string,token:string,input:Input,signal:AbortSignal,pick:Picker=pickUsbOriginal) {
  const {locale,...details} = input;
  if (locale !== 'ru' && locale !== 'de') throw new InvalidPhoto();
  return uploadPhoto(settings,instance,token,details,async() => {
    if (signal.aborted) throw new DeviceImportError('DEVICE_CANCELLED');
    if (pickerOpen) throw new DeviceImportError('DEVICE_BUSY');
    pickerOpen = true;
    try {
      const bytes = await pick(locale,signal);
      if (signal.aborted) throw new DeviceImportError('DEVICE_CANCELLED');
      if (!hasHeicBrand(bytes)) throw new InvalidPhoto();
      return bytes;
    } finally { pickerOpen = false; }
  });
}
