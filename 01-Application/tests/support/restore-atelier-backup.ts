// Run in a separate Node process with the server module condition, only on browser test data.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { getDataSettings } from '../../src/server/config/data-settings';
import { ACCESS_ENVIRONMENT_FILENAME, assertPrivateAccessStorage, readAccessEnvironment } from '../../src/server/config/data-environment';
import { copySnapshotPhotos, photoRoot } from '../../src/server/passport/photo-files';
import { backupApplicationDatabase } from '../../src/server/database/access-backup';
import { openReadonlyAccessDatabase } from '../../src/server/database/access-database';
import { initializeStorageDirectories } from '../../src/server/storage/storage-service';

const source = getDataSettings();
assertPrivateAccessStorage(source, 'test');
const environment = readAccessEnvironment(source);
assert.equal(environment.environment, 'test');
const backup = await backupApplicationDatabase(source);
assert.equal(backup.datasetId, environment.datasetId);
assert.equal(backup.restoreVerified, true);
const root = fs.mkdtempSync(path.join(source.dataRoot, 'restored-'));
const target = getDataSettings(process.cwd(), { RS_DATA_ROOT: root });
initializeStorageDirectories(target);
fs.copyFileSync(backup.backupPath, target.databasePath, fs.constants.COPYFILE_EXCL);
fs.copyFileSync(path.join(source.dataRoot, ACCESS_ENVIRONMENT_FILENAME), path.join(root, ACCESS_ENVIRONMENT_FILENAME), fs.constants.COPYFILE_EXCL);
assert.equal(createHash('sha256').update(fs.readFileSync(target.databasePath)).digest('hex'), backup.sha256);
assert.equal(copySnapshotPhotos(target.databasePath, backup.backupPath+'.photos', photoRoot(target)),backup.photoCount);
const restored = openReadonlyAccessDatabase(target);
try {
  assert.equal(restored.environment.datasetId, environment.datasetId);
  assert.equal(restored.sqlite.pragma('integrity_check', { simple: true }), 'ok');
  assert.deepEqual(restored.sqlite.pragma('foreign_key_check'), []);
} finally {
  restored.close();
}
process.stdout.write(root);
