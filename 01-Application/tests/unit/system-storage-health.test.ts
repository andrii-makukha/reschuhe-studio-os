import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createAccessTestRoot } from '../support/access-test-root';
import { backupApplicationDatabase } from '../../src/server/database/access-backup';
import { readAccessEnvironment } from '../../src/server/config/data-environment';
import { readSystemStorage } from '../../src/server/system-health/storage-health';

describe('manager storage and local restore evidence', () => {
  it('reads an actual verified restore, distinguishes absent and due evidence, and checks live storage without writing', async () => {
    const f = createAccessTestRoot();
    try {
      const id = readAccessEnvironment(f.settings).datasetId;
      const first = readSystemStorage(f.settings, id);
      expect(first.storage.state).toBe('available');
      expect(first.backup).toMatchObject({state:'unknown',lastVerifiedAt:null,issue:null});
      const snapshot = await backupApplicationDatabase(f.settings);
      const at = Date.parse(JSON.parse(fs.readFileSync(snapshot.manifestPath,'utf8')).createdAt);
      expect(readSystemStorage(f.settings,id,at).backup).toMatchObject({state:'verified',lastVerifiedAt:at,detectedAt:null});
      expect(readSystemStorage(f.settings,id,at+31*86400000).backup).toMatchObject({state:'due',lastVerifiedAt:at,issue:null});
      expect(readSystemStorage(f.settings,randomUUID(),at).backup).toMatchObject({state:'unknown',lastVerifiedAt:null});
      const saved = fs.readFileSync(snapshot.backupPath);
      fs.truncateSync(snapshot.backupPath, 128);
      expect(readSystemStorage(f.settings,id,at+1000).backup).toMatchObject({state:'attention',lastVerifiedAt:at,detectedAt:at+1000,issue:'changed'});
      fs.writeFileSync(snapshot.backupPath,saved);
      fs.renameSync(snapshot.backupPath,snapshot.backupPath+'.aside');
      expect(readSystemStorage(f.settings,id).backup).toMatchObject({state:'attention',lastVerifiedAt:at,issue:'missing'});
      fs.symlinkSync(snapshot.backupPath+'.aside',snapshot.backupPath);
      expect(readSystemStorage(f.settings,id).backup).toMatchObject({state:'attention',lastVerifiedAt:at,issue:'unreadable'});
      fs.renameSync(path.join(f.root,'Reports'),path.join(f.root,'Reports.aside'));
      expect(readSystemStorage(f.settings,id).storage.state).toBe('unavailable');
      expect(fs.existsSync(path.join(f.root,'Reports'))).toBe(false);
    } finally { f.cleanup(); }
  });

  it('a newer unverified attempt cannot mask the latest verified time; unsafe manifests are never followed', async () => {
    const f = createAccessTestRoot();
    try {
      const id = readAccessEnvironment(f.settings).datasetId;
      const snapshot = await backupApplicationDatabase(f.settings);
      const at = Date.parse(JSON.parse(fs.readFileSync(snapshot.manifestPath,'utf8')).createdAt);
      const now = at + 86400000;
      const time = new Date(now).toISOString().replace(/[:.]/g,'-');
      const other = path.join(path.dirname(snapshot.backupPath),'studio-database-'+time+'-'+randomUUID()+'.sqlite');
      fs.writeFileSync(other,'',{mode:0o600});
      expect(readSystemStorage(f.settings,id,now).backup).toMatchObject({state:'attention',lastVerifiedAt:at,detectedAt:now,issue:'unverified'});
      fs.symlinkSync(snapshot.manifestPath,other+'.manifest.json');
      expect(readSystemStorage(f.settings,id,now).backup).toMatchObject({state:'attention',lastVerifiedAt:at,detectedAt:now,issue:'unreadable'});
    } finally { f.cleanup(); }
  });
});
