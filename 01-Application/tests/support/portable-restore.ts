// F40 acceptance only. Both the source and the recovery target are disposable test datasets.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {pipeline} from 'node:stream/promises';
import {ACCESS_ENVIRONMENT_FILENAME, assertPrivateAccessStorage, readAccessEnvironment} from '../../src/server/config/data-environment';
import {getDataSettings} from '../../src/server/config/data-settings';
import {openReadonlyAccessDatabase} from '../../src/server/database/access-database';
import {backupApplicationDatabase} from '../../src/server/database/access-backup';
import {copySnapshotPhotos, photoRoot, variants} from '../../src/server/passport/photo-files';
import {initializeStorageDirectories} from '../../src/server/storage/storage-service';

function diskInfo(args: string[]) {
  const plist=execFileSync('/usr/sbin/diskutil',args);
  return JSON.parse(execFileSync('/usr/bin/plutil',['-convert','json','-o','-','-'],{input:plist,encoding:'utf8'}));
}

function physicalIdentity(volume: string) {
  assert(path.isAbsolute(volume) && path.dirname(volume)==='/Volumes' && fs.realpathSync(volume)===volume,
    'Select a mounted external volume directly under /Volumes');
  const info=diskInfo(['info','-plist',volume]);
  assert.equal(info.MountPoint,volume,'Select the mount point of the volume');
  const physical: string[]=diskInfo(['list','-plist','external','physical']).WholeDisks;
  const stores: {APFSPhysicalStore:string}[]=info.APFSPhysicalStores??[];
  const parents=stores.length
    ? stores.map(store=>diskInfo(['info','-plist','/dev/'+store.APFSPhysicalStore]).ParentWholeDisk)
    : [info.Whole===true ? info.DeviceIdentifier : info.ParentWholeDisk];
  assert(parents.every(disk=>typeof disk==='string' && physical.includes(disk)),
    'A physical external disk is required for external acceptance');
  assert(info.Internal!==true && !info.ReadOnlyVolume && !info.ReadOnlyMedia,'External volume must be writable');
  fs.accessSync(volume,fs.constants.W_OK);
  return {device:info.DeviceIdentifier,volume:info.VolumeUUID??null,dev:fs.statSync(volume).dev,parents};
}

async function fileHash(file: string) {
  const hash=createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

const source=getDataSettings();
assertPrivateAccessStorage(source,'test');
const environment=readAccessEnvironment(source);
assert.equal(environment.environment,'test');
assert.equal(path.dirname(source.dataRoot),path.resolve('..','.test-work'));
const volume=process.env.RS_F40_VOLUME;
const identity=volume===undefined ? undefined : physicalIdentity(volume);
if (identity) assert.notEqual(identity.dev,fs.statSync(source.dataRoot).dev,'Separate physical volume required');

const backup=await backupApplicationDatabase(source);
assert.equal(backup.datasetId,environment.datasetId);
assert.equal(backup.photoCount,4,'Expected four synthetic visit photos');
const work=fs.mkdtempSync(path.join(source.dataRoot,'portable-'));
const name=path.basename(backup.backupPath);
const manifestName=path.basename(backup.manifestPath);
const archive=path.join(work,'source.tar');
// An uncompressed tar keeps the SQLite/photo modes inside the file on non-POSIX volumes.
const tarOptions={env:{...process.env,COPYFILE_DISABLE:'1'}};
execFileSync('/usr/bin/tar',['-cf',archive,'-C',path.dirname(backup.backupPath),name,manifestName,
  name+'.photos','-C',source.dataRoot,ACCESS_ENVIRONMENT_FILENAME],tarOptions);
const archiveSha256=await fileHash(archive), archiveBytes=fs.statSync(archive).size;
const markerHash=await fileHash(path.join(source.dataRoot,ACCESS_ENVIRONMENT_FILENAME));
const manifestHash=await fileHash(backup.manifestPath);
const medium=volume??fs.mkdtempSync(path.join(work,'local-medium-'));
if (identity) assert.deepEqual(physicalIdentity(medium),identity,'Selected medium changed');
const space=fs.statfsSync(medium,{bigint:true});
assert(space.bavail*space.bsize>BigInt(archiveBytes),'Not enough space for the synthetic archive');
const directory=fs.mkdtempSync(path.join(medium,'ReSchuhe-F40-'));
if (identity) assert.equal(fs.statSync(directory).dev,identity.dev);
const archivePath=path.join(directory,'ReSchuhe-Studio-F40.tar');
const partial=archivePath+'.partial';
// Never replace an existing file. Only the closed archive crosses the medium.
await pipeline(fs.createReadStream(archive),fs.createWriteStream(partial,{flags:'wx',mode:0o600}));
const descriptor=fs.openSync(partial,fs.constants.O_RDWR|fs.constants.O_NOFOLLOW);
try { fs.fsyncSync(descriptor); }
finally { fs.closeSync(descriptor); }
if (identity) assert.deepEqual(physicalIdentity(medium),identity,'Selected medium changed');

// Reopen the carried file and stream it to fresh local storage. Only its verified bytes are extracted.
const carried=path.join(work,'returned.tar');
const fromMedium=await fs.promises.open(partial,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
try {
  const stat=await fromMedium.stat();
  assert(stat.isFile() && stat.size===archiveBytes);
  if (identity) assert.equal(stat.dev,identity.dev);
  await pipeline(fromMedium.createReadStream({autoClose:false}),fs.createWriteStream(carried,{flags:'wx',mode:0o600}));
} finally { await fromMedium.close(); }
assert.equal(await fileHash(carried),archiveSha256);

const parts=fs.mkdtempSync(path.join(work,'unpacked-'));
execFileSync('/usr/bin/tar',['-xpf',carried,'-C',parts],tarOptions);
const snapshot=path.join(parts,name),marker=path.join(parts,ACCESS_ENVIRONMENT_FILENAME);
const manifestFile=path.join(parts,manifestName);
assert.equal(await fileHash(manifestFile),manifestHash);
assert.equal(await fileHash(marker),markerHash);
const manifest=JSON.parse(fs.readFileSync(manifestFile,'utf8'));
assert.equal(manifest.environment,'test');
assert.equal(manifest.datasetId,environment.datasetId);
assert.equal(manifest.filename,name);
assert.equal(manifest.sha256,backup.sha256);

const root=fs.mkdtempSync(path.join(source.dataRoot,'restored-'));
const target=getDataSettings(process.cwd(),{RS_DATA_ROOT:root});
initializeStorageDirectories(target);
fs.copyFileSync(snapshot,target.databasePath,fs.constants.COPYFILE_EXCL);
fs.copyFileSync(marker,path.join(root,ACCESS_ENVIRONMENT_FILENAME),fs.constants.COPYFILE_EXCL);
assert.equal(await fileHash(target.databasePath),manifest.sha256);
const photoCount=copySnapshotPhotos(target.databasePath,snapshot+'.photos',photoRoot(target));
assert.equal(photoCount,backup.photoCount);
const restored=openReadonlyAccessDatabase(target);
try {
  assert.equal(restored.environment.datasetId,environment.datasetId);
  assert.equal(restored.sqlite.pragma('integrity_check',{simple:true}),'ok');
  assert.deepEqual(restored.sqlite.pragma('foreign_key_check'),[]);
} finally { restored.close(); }
if (identity) assert.deepEqual(physicalIdentity(medium),identity,'Selected medium changed');
assert(!fs.existsSync(archivePath));
fs.renameSync(partial,archivePath);
process.stdout.write(JSON.stringify({root,mode:identity?'external':'rehearsal',archivePath,archiveSha256,archiveBytes,
  payloadFiles:3+photoCount*variants.length,photoCount,volumeIdentityVerified:Boolean(identity),fsyncCompleted:true}));
