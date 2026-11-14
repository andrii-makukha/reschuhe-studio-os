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
  constructor(readonly code: 'DEVICE_BUSY' | 'DEVICE_UNAVAILABLE' | 'DEVICE_CANCELLED') { super(code); }
}
type Picker = (locale:'de'|'ru',signal:AbortSignal)=>Promise<Buffer>;
let pickerOpen = false;
const pickOriginal: Picker = (locale,signal) => new Promise((resolve,reject) => {
  const program = path.join(process.cwd(),'.native','usb-photo');
  execFile(program,[locale],{encoding:'buffer',signal,timeout:180000,killSignal:'SIGKILL',maxBuffer:PHOTO_MAX_BYTES},(error,stdout) => {
    if (!error && stdout.length) resolve(stdout);
    else if (error?.code === 3 || signal.aborted) reject(new DeviceImportError('DEVICE_CANCELLED'));
    else reject(new DeviceImportError('DEVICE_UNAVAILABLE'));
  });
});

// The source callback runs only after write-scope validation. uploadPhoto rechecks the assignment after selection.
export function importDevicePhoto(settings:DataSettings,instance:string,token:string,input:Input,signal:AbortSignal,pick:Picker=pickOriginal) {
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
