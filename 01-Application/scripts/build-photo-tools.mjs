// Build for this Mac at setup/build time. No compiler or private temporary files on the upload path.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, renameSync, statSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = fileURLToPath(new URL('../', import.meta.url));
const output = resolve(app,'.native');
mkdirSync(output,{recursive:true,mode:0o700});
const compiler = '/usr/bin/xcrun';
const targets = {
  'studio-mailbox':['Foundation','Security'],
  'heic-preview':['Foundation','CoreGraphics','ImageIO','UniformTypeIdentifiers'],
  'visit-camera':['AppKit','CoreImage','ImageIO','UniformTypeIdentifiers','CoreGraphics'],
  'usb-photo':['AppKit','ImageCaptureCore'],
};
for (const [name, frameworks] of Object.entries(targets)) {
  const isCamera = name === 'visit-camera';
  const contents = resolve(output,'ReSchuhe Studio Camera.app','Contents');
  const source = resolve(app,'native',name+'.m');
  const binary = isCamera ? resolve(contents,'MacOS',name) : resolve(output,name);
  const plist = resolve(app,'native',isCamera?'visit-camera.plist':'usb-info.plist');
  if (isCamera) {
    mkdirSync(resolve(contents,'MacOS'),{recursive:true,mode:0o700});
    copyFileSync(plist,resolve(contents,'Info.plist'));
  }
  const inputs = [source,fileURLToPath(import.meta.url),...(name === 'usb-photo' || isCamera ? [plist] : [])];
  const current = statSync(binary,{throwIfNoEntry:false});
  if (current && inputs.every(file=>statSync(file).mtimeMs <= current.mtimeMs)) continue;
  const pending = binary+'.'+process.pid;
  try {
    const metadata = name === 'usb-photo' ? ['-Wl,-sectcreate,__TEXT,__info_plist,'+plist] : [];
    execFileSync(compiler,['clang','-fobjc-arc','-O2','-Wall','-Wextra','-Werror','-Wno-unused-parameter',
      ...frameworks.flatMap(f=>['-framework',f]),...metadata,source,'-o',pending],{stdio:'inherit'});
    renameSync(pending,binary);
  } finally { rmSync(pending,{force:true}); }
}

// T-006: the linker's automatic ad-hoc signature names a tool after its temporary file (visit-camera.<pid>), so every build
// looked like a new program to macOS, and the camera's Info.plist (bundle id, usage text) was not bound. Each tool is
// signed with a fixed identifier; the camera as a whole bundle, so its Info.plist is sealed. A tool that already
// verifies is left alone: re-signing a binary that may be running would change it under the running process.
const codesign = '/usr/bin/codesign';
const signed = {
  'ReSchuhe Studio Camera.app':'studio.reschuhe.visit-camera',
  'usb-photo':'studio.reschuhe.atelier.usb-photo',
  'heic-preview':'studio.reschuhe.heic-preview',
  'studio-mailbox':'studio.reschuhe.studio-mailbox',
};
const details = path => spawnSync(codesign,['-dv',path],{encoding:'utf8'}).stderr ?? ''; // codesign -dv reports on stderr
const verifies = path => { try { execFileSync(codesign,['--verify','--strict',path],{stdio:'ignore'}); return true; } catch { return false; } };
for (const [name,id] of Object.entries(signed)) {
  const path = resolve(output,name);
  if (verifies(path) && new RegExp('^Identifier='+id.replaceAll('.','\\.')+'$','m').test(details(path))) continue;
  execFileSync(codesign,['--force','--sign','-','--identifier',id,path],{stdio:['ignore','ignore','inherit']});
  if (!verifies(path)) throw new Error('T-006: the signature of '+name+' does not verify');
}
