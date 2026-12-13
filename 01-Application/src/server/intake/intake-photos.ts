import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { INTAKE_PHOTO_TTL_MS, type IntakePhoto } from '@/intake/intake-contract';
import type { DataSettings } from '../config/data-settings';
import { assertPrivateAccessDirectory, assertPrivateAccessFile } from '../config/data-environment';
import type { Sqlite } from '../customer-workspace/customer-repository';
import { digest, privateDirectory } from '../passport/photo-files';
import { resolveStoragePath } from '../storage/storage-paths';

/**
 * F65 (owner decision 13.12.2026): photos taken before "Accept" go straight to disk, into a separate folder of drafts
 * under the studio data root (never the browser, never VisitPhotos). A photo of an intake that is not accepted is
 * deleted after 24 hours, at once when the intake is cancelled or its pair removed, and after it was copied to the
 * visit on acceptance. Every staging and every deletion is written to the security journal (access_security_events)
 * with the order, the pair and the reason — never the image. The folder is not part of the backup: drafts are temporary.
 */
const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
interface Meta { itemId: string; actorId: string; at: number; hash: string; bytes: number }
export type DiscardReason = 'cancelled' | 'removed' | 'expired' | 'accepted' | 'deleted';

export const draftRoot = (settings: DataSettings) => resolveStoragePath(settings, 'IntakeDrafts');
function folder(root: string, orderId: string, photoId?: string) {
  if (!idPattern.test(orderId) || (photoId !== undefined && !idPattern.test(photoId))) throw Object.assign(new Error('INVALID_INPUT'), { code: 'INVALID_INPUT' });
  return photoId ? path.join(/* turbopackIgnore: true */ root, orderId, photoId) : path.join(/* turbopackIgnore: true */ root, orderId);
}
function writePrivate(dir: string, name: string, bytes: Buffer | string) {
  const fd = fs.openSync(path.join(dir, name), 'wx', 0o600);
  try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
function readPrivate(file: string) {
  assertPrivateAccessFile(file);
  const fd = fs.openSync(/* turbopackIgnore: true */ file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try { return fs.readFileSync(fd); } finally { fs.closeSync(fd); }
}
function meta(dir: string): Meta | null {
  try { return JSON.parse(readPrivate(path.join(dir, 'meta.json')).toString('utf8')) as Meta; } catch { return null; }
}

/** Writes one staged photo; the original bytes stay as they came, the thumbnail is for the screen. */
export function stagePhoto(settings: DataSettings, orderId: string, itemId: string, actorId: string, original: Buffer, thumb: Buffer, now: number): IntakePhoto {
  const root = draftRoot(settings);
  privateDirectory(root, true);
  const order = folder(root, orderId);
  privateDirectory(order, true);
  const id = randomUUID(), dir = folder(root, orderId, id), pending = path.join(order, '.pending-' + id);
  privateDirectory(pending, true);
  writePrivate(pending, 'original.bin', original);
  writePrivate(pending, 'thumb.jpg', thumb);
  writePrivate(pending, 'meta.json', JSON.stringify({ itemId, actorId, at: now, hash: digest(original), bytes: original.length } satisfies Meta));
  fs.renameSync(pending, dir);
  return { id, itemId, at: now };
}

export function listPhotos(settings: DataSettings, orderId: string): IntakePhoto[] {
  const root = draftRoot(settings), order = folder(root, orderId);
  if (!fs.existsSync(order)) return [];
  assertPrivateAccessDirectory(order);
  return fs.readdirSync(order).filter(name => idPattern.test(name)).flatMap(id => {
    const data = meta(path.join(order, id));
    return data ? [{ id, itemId: data.itemId, at: data.at }] : [];
  }).sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}

export function readStaged(settings: DataSettings, orderId: string, photoId: string, variant: 'original' | 'thumb') {
  const dir = folder(draftRoot(settings), orderId, photoId);
  assertPrivateAccessDirectory(dir);
  const data = meta(dir);
  const bytes = readPrivate(path.join(dir, variant === 'original' ? 'original.bin' : 'thumb.jpg'));
  if (!data || (variant === 'original' && (bytes.length !== data.bytes || digest(bytes) !== data.hash))) throw Object.assign(new Error('PHOTO_UNAVAILABLE'), { code: 'PHOTO_UNAVAILABLE' });
  return bytes;
}

/** The journal entry of a staged or deleted draft photo. actor is null when the 24-hour rule deletes it. */
export function journalPhoto(db: Sqlite, actorId: string | null, event: 'IntakePhotoStaged' | 'IntakePhotoDiscarded', details: { orderId: string; itemId: string; photoId: string; reason?: DiscardReason }, now: number) {
  db.prepare('INSERT INTO access_security_events(id,occurred_at,event,actor_id,target_id,reason) VALUES(?,?,?,?,NULL,?)')
    .run(randomUUID(), now, event, actorId, JSON.stringify(details));
}

/** Deletes the chosen photos of an order (all when no filter); returns what was deleted for the journal. */
export function discardPhotos(settings: DataSettings, orderId: string, keep: (photo: IntakePhoto) => boolean = () => false): IntakePhoto[] {
  const root = draftRoot(settings), order = folder(root, orderId), removed: IntakePhoto[] = [];
  for (const photo of listPhotos(settings, orderId)) {
    if (keep(photo)) continue;
    fs.rmSync(folder(root, orderId, photo.id), { recursive: true, force: true });
    removed.push(photo);
  }
  if (fs.existsSync(order) && !fs.readdirSync(order).some(name => idPattern.test(name))) fs.rmSync(order, { recursive: true, force: true });
  return removed;
}

/** Photos older than 24 hours, of any intake; called before every intake read and write. */
export function expiredPhotos(settings: DataSettings, now: number): { orderId: string; photo: IntakePhoto }[] {
  const root = draftRoot(settings);
  if (!fs.existsSync(root)) return [];
  const expired: { orderId: string; photo: IntakePhoto }[] = [];
  for (const orderId of fs.readdirSync(root).filter(name => idPattern.test(name))) {
    for (const photo of discardPhotos(settings, orderId, photo => now - photo.at < INTAKE_PHOTO_TTL_MS)) expired.push({ orderId, photo });
  }
  return expired;
}
