import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import type { IntakeAcceptResult, IntakeContext, IntakeDraftView, IntakeErrorCode, IntakeOffer, IntakePairInput, IntakeSaveResult, IntakeScanResult } from '@/intake/intake-contract';
import { INTAKE_MAX_PHOTOS_PER_PAIR } from '@/intake/intake-contract';
import { pairFields, pairOf, typeKeyOf } from '@/intake/intake-pairs';
import { dueAt, extraCodes, rateCodes, rateSizes, shelfHasRoom, type RateMap, type RateSize, type ShelfCapacity } from '@/intake/intake-rules';
import { defectKinds, defectSides, defectZones, maxVisitDefects } from '@/order-workspace/defect-location';
import type { OrderItemFieldsInput } from '@/order-workspace/order-contract';
import { shoeColors, shoeMaterials, shoeTypes, visitConditions } from '@/order-workspace/shoe-presets';
import { zoneOf } from '@/pickup/reception-shelves';
import { calculateMoney } from '@/service-pricing/money-calculation';
import type { AccessPermission } from '@/staff-access/access-contract';
import type { DataSettings } from '../config/data-settings';
import { accountRow, accountView, many, one, type Sqlite } from '../customer-workspace/customer-repository';
import { openAccessDatabase, openReadonlyAccessDatabase } from '../database/access-database';
import { readDaySummary } from '../day-summary/read-summary';
import * as orderRepository from '../order-workspace/order-repository';
import { createOrderWorkspace } from '../order-workspace/order-service';
import { uploadPhoto } from '../passport/service';
import { preparePhoto } from '../passport/photo-image';
import type { Input } from '../processing/lot-request';
import { receptionDocuments } from '../reception-documents/service';
import { createOrderPricing } from '../service-pricing/pricing-service';
import { readSetting } from '../settings/settings-store';
import { calendarSettings } from '../shifts/control';
import { createStaffAccess } from '../staff-access/staff-access-service';
import { discardPhotos, expiredPhotos, journalPhoto, listPhotos, readStaged, stagePhoto, type DiscardReason } from './intake-photos';

/**
 * S11 / F65: the one-screen intake. It composes the existing commands in their existing order — customer, draft
 * order and items (orders), registration with shelves, commercial draft, service lines and the customer's agreement
 * (pricing), visit photos (passport), the reception document — so the screen changes how many steps an employee
 * makes, not what the studio records.
 */
export class IntakeError extends Error { constructor(readonly code: IntakeErrorCode) { super(code); } }
const fail = (code: IntakeErrorCode): never => { throw new IntakeError(code); };
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const id = (value: unknown) => typeof value === 'string' && uuid.test(value) ? value : fail('INVALID_INPUT');
const keys = (input: Input, allowed: readonly string[]) => { if (Object.keys(input).some(key => !allowed.includes(key))) fail('INVALID_INPUT'); };
/** A sub-command of one acceptance: repeating the acceptance repeats the same commands, which replay. */
export function derivedCommand(commandId: string, step: string) {
  const hex = createHash('sha256').update(commandId + ':' + step).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${(8 + (parseInt(hex[16]!, 16) & 3)).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

type Connection = { sqlite: Sqlite; environment: { datasetId: string } };
interface Scope { db: Sqlite; connection: Connection; actor: string; now: number; authorize: (permission: AccessPermission) => void }
function transaction<T>(settings: DataSettings, instance: string, token: string, write: boolean, permissions: readonly AccessPermission[], action: (scope: Scope) => T, clock?: number): T {
  const connection = write ? openAccessDatabase(settings) : openReadonlyAccessDatabase(settings);
  try {
    const db = connection.sqlite;
    const run = db.transaction(() => {
      const now = clock ?? Date.now();
      const auth = createStaffAccess(settings, { runtimeInstanceId: instance, now: () => now });
      const authorize = (permission: AccessPermission) => { auth.authorizeInTransaction(db, connection.environment.datasetId, token, permission); };
      const actor = auth.authorizeInTransaction(db, connection.environment.datasetId, token, 'orders:create').employeeId;
      for (const permission of ['customers:read', ...permissions] as const) authorize(permission);
      return action({ db, connection, actor, now, authorize });
    });
    return write ? run.immediate() : run.deferred();
  } finally { connection.close(); }
}

/** Pairs on each fixed shelf now: placed tags that are not handed over (a split root counts through its parts). */
function occupancy(db: Sqlite): Record<string, number> {
  const rows = many<{ name: string; n: number }>(db, `SELECT l.name,count(*) n FROM pickup_tags t
    JOIN pickup_placements p ON p.tag_id=t.id AND p.version=(SELECT max(version) FROM pickup_placements WHERE tag_id=t.id)
    JOIN pickup_locations l ON l.id=p.location_id
    WHERE l.name IS NOT NULL AND NOT EXISTS(SELECT 1 FROM pickup_handovers h WHERE h.tag_id=t.id)
      AND NOT (t.part=0 AND EXISTS(SELECT 1 FROM pickup_tags c WHERE c.root_id=t.root_id AND c.part>0))
    GROUP BY l.id`);
  return Object.fromEntries(rows.filter(row => zoneOf(row.name)).map(row => [row.name.toUpperCase(), row.n]));
}

function offers(db: Sqlite): IntakeOffer[] {
  const codes = [...Object.values(rateCodes), ...extraCodes];
  const rows = many<{ serviceId: string; code: string; nameDe: string; nameRu: string; priceVersionId: string; cents: number; basis: 'GROSS' | 'NET'; rateBps: number }>(db, `
    SELECT c.id serviceId,c.code,s.name_de nameDe,s.name_ru nameRu,p.id priceVersionId,p.amount_cents cents,p.basis,t.rate_bps rateBps
    FROM service_catalog c JOIN service_catalog_revisions s ON s.service_id=c.id AND s.version=c.version
    JOIN service_price_versions p ON p.service_id=c.id AND p.kind='B2C' AND p.unit='pair' AND p.is_current=1 AND p.active=1
    JOIN tax_configuration_versions t ON t.id=p.tax_configuration_id AND t.is_current=1 AND t.active=1 AND t.mode='vat' AND t.rate_bps IS NOT NULL
    WHERE s.status='active' AND c.code IN (SELECT value FROM json_each(?)) ORDER BY c.code`, JSON.stringify(codes));
  return rows.map(row => {
    const size = rateSizes.find(entry => rateCodes[entry] === row.code) ?? null;
    const gross = calculateMoney([{ id: row.priceVersionId, quantity: 1, unitPriceCents: row.cents, basis: row.basis, rateBps: row.rateBps }]).grossCents;
    return { code: row.code, size, kind: size ? 'base' : 'extra', serviceId: row.serviceId, priceVersionId: row.priceVersionId, nameDe: row.nameDe, nameRu: row.nameRu, grossCents: gross, rateBps: row.rateBps };
  });
}

function load(db: Sqlite, now: number): IntakeContext['load'] {
  try {
    const plan = readDaySummary(db, now).shiftPlan, box = plan.dryBox;
    return { atRisk: plan.orders.filter(order => order.risk === 'atRisk').length, overdue: plan.orders.filter(order => order.risk === 'overdue').length,
      dryBox: !box ? 'none' : box.outOfOrder ? 'out' : box.bookable > 0 ? 'free' : 'full' };
  } catch { return { atRisk: 0, overdue: 0, dryBox: 'none' }; }
}

function customerOf(db: Sqlite, accountId: string) {
  const account = accountView(accountRow(db, accountId, 'B2C'));
  return { id: account.id, number: account.number, displayName: account.displayName, phone: account.phone, version: account.version };
}

/** Removes expired draft photos (24 hours) and writes each removal to the journal; the system is the actor. */
function sweep(settings: DataSettings, instance: string, token: string, now = Date.now()) {
  const expired = expiredPhotos(settings, now);
  if (!expired.length) return;
  transaction(settings, instance, token, true, [], ({ db }) => {
    for (const { orderId, photo } of expired) journalPhoto(db, null, 'IntakePhotoDiscarded', { orderId, itemId: photo.itemId, photoId: photo.id, reason: 'expired' }, now);
  });
}
function discardAndJournal(settings: DataSettings, db: Sqlite, actor: string, orderId: string, reason: DiscardReason, now: number, keep?: (itemId: string, photoId: string) => boolean) {
  for (const photo of discardPhotos(settings, orderId, keep ? photo => keep(photo.itemId, photo.id) : undefined))
    journalPhoto(db, actor, 'IntakePhotoDiscarded', { orderId, itemId: photo.itemId, photoId: photo.id, reason }, now);
}

function context(settings: DataSettings, instance: string, token: string): IntakeContext {
  sweep(settings, instance, token);
  return transaction(settings, instance, token, false, ['catalog:read', 'pricing:read'], ({ db, actor, now }) => {
    const serviceDays = readSetting(db, 'intake.service-days') as number, due = dueAt(now, calendarSettings(db), serviceDays);
    const drafts = many<{ orderId: string; accountId: string; pairs: number; updatedAt: number }>(db, `SELECT o.id orderId,o.account_id accountId,o.updated_at updatedAt,
      (SELECT count(*) FROM order_items i WHERE i.order_id=o.id) pairs FROM orders o
      WHERE o.lifecycle='Draft' AND o.kind='B2C' AND o.created_by=? AND (SELECT count(*) FROM order_items i WHERE i.order_id=o.id)>0
        AND NOT EXISTS(SELECT 1 FROM order_items i WHERE i.order_id=o.id AND (i.unit<>'pair' OR i.mode='group'))
      ORDER BY o.updated_at DESC LIMIT 10`, actor);
    return {
      now, due: { date: due.date, minutes: due.minutes }, serviceDays, rateMap: readSetting(db, 'intake.rate-by-type') as RateMap,
      capacity: readSetting(db, 'shelves.capacity') as ShelfCapacity, occupied: occupancy(db), offers: offers(db),
      issuerReady: !!one(db, 'SELECT 1 FROM document_issuers LIMIT 1'), load: load(db, now),
      drafts: drafts.map(row => { const customer = customerOf(db, row.accountId); return { orderId: row.orderId, customerName: customer.displayName, customerNumber: customer.number, pairs: row.pairs, updatedAt: row.updatedAt }; }),
    };
  });
}

function draftView(settings: DataSettings, db: Sqlite, orderId: string): IntakeDraftView {
  const row = orderRepository.orderRow(db, orderId);
  if (row.kind !== 'B2C' || row.lifecycle !== 'Draft') fail('NOT_AVAILABLE');
  const detail = orderRepository.orderDetail(db, row);
  if (detail.items.some(item => item.unit !== 'pair' || item.mode === 'group')) fail('NOT_AVAILABLE');
  return {
    orderId: row.id, version: row.version, customer: customerOf(db, row.account_id),
    pairs: detail.items.map(item => ({ ...pairOf({ ...item, assetId: item.mode === 'existing' ? item.assetId : null }), assetNumber: item.mode === 'existing' ? item.assetNumber : null })),
    photos: listPhotos(settings, row.id),
  };
}
function draft(settings: DataSettings, instance: string, token: string, input: Input) {
  keys(input, ['action', 'orderId']);
  const orderId = id(input.orderId);
  return transaction(settings, instance, token, false, ['orders:read'], ({ db }) => draftView(settings, db, orderId));
}

const optionKeys = (value: unknown, options: readonly { key: string }[], max: number) =>
  Array.isArray(value) && value.length <= max && value.every(key => options.some(option => option.key === key)) && new Set(value).size === value.length ? value as string[] : fail('INVALID_INPUT');
const shortText = (value: unknown, max: number) => typeof value === 'string' && value.length <= max && !/[\p{Cc}\p{Cs}]/u.test(value) ? value : fail('INVALID_INPUT');
function pairInput(value: unknown): IntakePairInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail('INVALID_INPUT');
  const pair = value as Input;
  keys(pair, ['key', 'itemId', 'assetId', 'type', 'brand', 'model', 'size', 'colors', 'materials', 'conditions', 'defects']);
  const type = shortText(pair.type, 40);
  if (type && !shoeTypes.some(entry => entry.key === type)) fail('INVALID_INPUT');
  const defects = Array.isArray(pair.defects) && pair.defects.length <= maxVisitDefects ? pair.defects.map(entry => {
    const defect = entry as Input;
    if (!defect || typeof defect !== 'object' || !defectKinds.includes(defect.kind as never) || !defectZones.includes(defect.zone as never) || !defectSides.includes(defect.side as never) || Object.keys(defect).length !== 3) return fail('INVALID_INPUT');
    return { kind: defect.kind, zone: defect.zone, side: defect.side } as IntakePairInput['defects'][number];
  }) : fail('INVALID_INPUT');
  const conditions = optionKeys(pair.conditions, visitConditions, visitConditions.length);
  if (conditions.filter(key => visitConditions.find(option => option.key === key)?.group === 'soiling').length > 1) fail('INVALID_INPUT');
  return {
    key: shortText(pair.key, 64), itemId: pair.itemId === null ? null : id(pair.itemId), assetId: pair.assetId === null ? null : id(pair.assetId), type,
    brand: shortText(pair.brand, 120), model: shortText(pair.model, 120), size: shortText(pair.size, 20),
    colors: optionKeys(pair.colors, shoeColors, 4), materials: optionKeys(pair.materials, shoeMaterials, 4), conditions, defects,
  };
}
/** The stored fields of an item that a pair of the screen writes; equal fields are not written again. */
const comparable = (fields: OrderItemFieldsInput) => JSON.stringify([fields.mode, fields.assetId, fields.category, fields.description, fields.brand, fields.model, fields.size, fields.color, fields.material, fields.conditionNote, fields.defects ?? []]);

function save(settings: DataSettings, instance: string, token: string, input: Input): IntakeSaveResult {
  keys(input, ['action', 'orderId', 'expectedVersion', 'customerId', 'locale', 'pairs']);
  const orderId = input.orderId === null ? null : id(input.orderId), customerId = id(input.customerId);
  const locale = input.locale === 'de' || input.locale === 'ru' ? input.locale : fail('INVALID_INPUT');
  const expected = input.expectedVersion;
  if (orderId && (typeof expected !== 'number' || !Number.isSafeInteger(expected) || expected < 1)) fail('INVALID_INPUT');
  if (!Array.isArray(input.pairs) || input.pairs.length > 50) fail('INVALID_INPUT');
  const pairs = (input.pairs as unknown[]).map(pairInput);
  if (new Set(pairs.map(pair => pair.key)).size !== pairs.length) fail('INVALID_INPUT');
  return transaction(settings, instance, token, true, ['orders:update', 'assets:select'], ({ db, connection, actor, now }) => {
    const orders = createOrderWorkspace(settings, { runtimeInstanceId: instance, now: () => now }, connection);
    const account = accountRow(db, customerId, 'B2C');
    if (account.status !== 'active') fail('ARCHIVED');
    let current = orderId, version = typeof expected === 'number' ? expected : 0;
    if (current) {
      const row = orderRepository.orderRow(db, current);
      if (row.kind !== 'B2C' || row.lifecycle !== 'Draft' || cancelledHere(db, row.id)) fail('NOT_AVAILABLE');
      if (row.account_id !== customerId || row.version !== version) fail('CONFLICT');
    }
    // Pairs without a type are still being chosen; they stay on the screen until the first choice.
    const ready = pairs.filter(pair => pair.type || pair.assetId);
    if (!current) {
      if (!ready.length) return { orderId: '', version: 0, items: [] };
      const created = orders.createDraft(token, { accountId: customerId, kind: 'B2C', commandId: randomUUID() });
      current = created.orderId; version = created.version;
    }
    const stored = new Map(orderRepository.items(db, current).map(item => [item.id, orderRepository.itemView(item)]));
    const result: { key: string; itemId: string }[] = [];
    const wanted = new Set(ready.map(pair => pair.itemId).filter(Boolean));
    for (const [itemId] of stored) if (!wanted.has(itemId)) {
      version = orders.removeItem(token, { id: current, expectedVersion: version, commandId: randomUUID(), itemId }).version;
      discardAndJournal(settings, db, actor, current, 'removed', now, item => item !== itemId);
    }
    for (const pair of ready) {
      const existing = pair.itemId ? stored.get(pair.itemId) ?? fail('CONFLICT') : null;
      const passport = pair.assetId ? orderRepository.characteristics(orderRepository.assetRow(db, customerId, 'B2C', pair.assetId)) : undefined;
      if (pair.assetId && !passport) fail('NOT_AVAILABLE');
      const fields = pairFields(pair, locale, passport && { ...passport, category: passport.category, description: passport.description });
      if (existing) {
        const before = { ...existing, mode: existing.mode, assetId: existing.mode === 'existing' ? existing.assetId : null, defects: existing.defects ?? [] } as unknown as OrderItemFieldsInput;
        if (comparable(before) !== comparable(fields)) version = orders.updateItem(token, { id: current, expectedVersion: version, commandId: randomUUID(), itemId: existing.id, ...fields, dueDate: existing.dueDate }).version;
        result.push({ key: pair.key, itemId: existing.id });
      } else {
        const added = orders.addItem(token, { id: current, expectedVersion: version, commandId: randomUUID(), ...fields });
        version = added.version; result.push({ key: pair.key, itemId: added.itemId! });
      }
    }
    return { orderId: current, version, items: result };
  });
}

function scan(settings: DataSettings, instance: string, token: string, input: Input): IntakeScanResult {
  keys(input, ['action', 'code']);
  const code = typeof input.code === 'string' && /^AS-\d{6,12}$/i.test(input.code.trim()) ? input.code.trim().toUpperCase() : fail('INVALID_INPUT');
  return transaction(settings, instance, token, false, ['assets:read'], ({ db }) => {
    const asset = one<orderRepository.AssetRow>(db, 'SELECT * FROM assets WHERE display_number=?', code);
    if (!asset || asset.kind !== 'B2C' || asset.unit !== 'pair') return fail('NOT_AVAILABLE');
    if (one(db, 'SELECT 1 FROM active_asset_visits WHERE asset_id=?', asset.id)) fail('ASSET_ACTIVE');
    const customer = customerOf(db, asset.account_id);
    const pair = pairOf({ id: randomUUID(), assetId: asset.id, category: asset.category, brand: asset.brand, model: asset.model, size: asset.size, color: asset.color, material: asset.material, conditionNote: null });
    return { customer, pair: { ...pair, itemId: null, type: typeKeyOf(asset.category), assetNumber: asset.display_number } };
  });
}

/** F65.1: the intake refuses a draft it cancelled itself while that draft is still empty (an emptied pair list alone is not a cancel). */
const cancelledHere = (db: Sqlite, orderId: string) => !orderRepository.items(db, orderId).length
  && !!one(db, "SELECT 1 FROM access_security_events WHERE event='IntakeCancelled' AND json_extract(reason,'$.orderId')=? LIMIT 1", orderId);
function cancel(settings: DataSettings, instance: string, token: string, input: Input) {
  keys(input, ['action', 'orderId', 'expectedVersion']);
  const orderId = id(input.orderId), expected = input.expectedVersion;
  if (typeof expected !== 'number' || !Number.isSafeInteger(expected)) fail('INVALID_INPUT');
  return transaction(settings, instance, token, true, ['orders:update'], ({ db, connection, actor, now }) => {
    const orders = createOrderWorkspace(settings, { runtimeInstanceId: instance, now: () => now }, connection);
    const row = orderRepository.orderRow(db, orderId);
    if (row.kind !== 'B2C' || row.lifecycle !== 'Draft') fail('NOT_AVAILABLE');
    if (row.version !== expected) fail('CONFLICT');
    // F65.1: a draft order is not deleted (F80 decides that). Without its pairs it is a cancelled intake: no number, tag or
    // document was ever given, it leaves the order list and search and is shown only under "Cancelled intakes".
    let version = row.version;
    const pairs = orderRepository.items(db, orderId);
    for (const item of pairs) version = orders.removeItem(token, { id: orderId, expectedVersion: version, commandId: randomUUID(), itemId: item.id }).version;
    const photos = discardPhotos(settings, orderId);
    for (const photo of photos) journalPhoto(db, actor, 'IntakePhotoDiscarded', { orderId, itemId: photo.itemId, photoId: photo.id, reason: 'cancelled' }, now);
    db.prepare('INSERT INTO access_security_events(id,occurred_at,event,actor_id,target_id,reason) VALUES(?,?,?,?,NULL,?)')
      .run(randomUUID(), now, 'IntakeCancelled', actor, JSON.stringify({ orderId, pairs: pairs.length, photos: photos.length }));
    return { orderId, version };
  });
}

function discardOne(settings: DataSettings, instance: string, token: string, input: Input) {
  keys(input, ['action', 'orderId', 'photoId']);
  const orderId = id(input.orderId), photoId = id(input.photoId);
  return transaction(settings, instance, token, true, ['orders:update'], ({ db, actor, now }) => {
    const row = orderRepository.orderRow(db, orderId);
    if (row.kind !== 'B2C' || row.lifecycle !== 'Draft') fail('NOT_AVAILABLE');
    discardAndJournal(settings, db, actor, orderId, 'deleted', now, (_, photo) => photo !== photoId);
    return { orderId, photoId };
  });
}

/** Stages a photo of a pair of a draft intake; the bytes are checked and a thumbnail is made before anything is written. */
export async function stageIntakePhoto(settings: DataSettings, instance: string, token: string, input: Input, source: () => Promise<Buffer>) {
  keys(input, ['orderId', 'itemId', 'locale', 'label']);
  const orderId = id(input.orderId), itemId = id(input.itemId);
  const check = (db: Sqlite) => {
    const row = orderRepository.orderRow(db, orderId);
    if (row.kind !== 'B2C' || row.lifecycle !== 'Draft' || !orderRepository.items(db, orderId).some(item => item.id === itemId)) fail('NOT_AVAILABLE');
    if (listPhotos(settings, orderId).filter(photo => photo.itemId === itemId).length >= INTAKE_MAX_PHOTOS_PER_PAIR) fail('CONFLICT');
  };
  transaction(settings, instance, token, false, ['orders:update'], ({ db }) => check(db));
  const original = await source();
  const prepared = await preparePhoto(original);
  return transaction(settings, instance, token, true, ['orders:update'], ({ db, actor, now }) => {
    check(db);
    const photo = stagePhoto(settings, orderId, itemId, actor, original, prepared.files.thumb, now);
    journalPhoto(db, actor, 'IntakePhotoStaged', { orderId, itemId, photoId: photo.id }, now);
    return photo;
  });
}
export function intakePhotoThumb(settings: DataSettings, instance: string, token: string, input: Input) {
  keys(input, ['orderId', 'photoId']);
  const orderId = id(input.orderId), photoId = id(input.photoId);
  transaction(settings, instance, token, false, ['orders:read'], ({ db }) => { if (orderRepository.orderRow(db, orderId).kind !== 'B2C') fail('NOT_AVAILABLE'); });
  try { return readStaged(settings, orderId, photoId, 'thumb'); } catch { return fail('PHOTO_UNAVAILABLE'); }
}

function acceptInput(input: Input) {
  keys(input, ['action', 'commandId', 'orderId', 'expectedVersion', 'locale', 'shelves', 'services', 'agreementConfirmed', 'payment', 'expectedGrossCents']);
  const commandId = id(input.commandId), orderId = id(input.orderId), expectedVersion = input.expectedVersion, gross = input.expectedGrossCents;
  if (typeof expectedVersion !== 'number' || !Number.isSafeInteger(expectedVersion) || typeof gross !== 'number' || !Number.isSafeInteger(gross) || gross < 0) fail('INVALID_INPUT');
  const locale = input.locale === 'de' || input.locale === 'ru' ? input.locale : fail('INVALID_INPUT');
  if (input.agreementConfirmed !== true) fail('INVALID_INPUT');
  const record = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value) ? value as Input : fail('INVALID_INPUT');
  const shelves = Object.fromEntries(Object.entries(record(input.shelves)).map(([item, shelf]) => [id(item), typeof shelf === 'string' && zoneOf(shelf) ? shelf : fail('INVALID_INPUT')]));
  const services = Object.fromEntries(Object.entries(record(input.services)).map(([item, list]) =>
    [id(item), Array.isArray(list) && list.length >= 1 && list.length <= 4 && new Set(list).size === list.length ? list.map(id) : fail('INVALID_INPUT')]));
  const payment = record(input.payment);
  const plan = payment.choice === 'invoice' && Object.keys(payment).length === 1 ? { choice: 'invoice' as const }
    : payment.choice === 'paid' && (payment.source === 'till' || payment.source === 'bank') && Object.keys(payment).length === 2 ? { choice: 'paid' as const, source: payment.source as 'till' | 'bank' } : fail('INVALID_INPUT');
  return { commandId, orderId, expectedVersion: expectedVersion as number, gross: gross as number, locale, shelves, services, plan };
}

/**
 * Step 1 in one transaction: due dates, registration with the shelves, the commercial draft with the chosen lines, the
 * agreement. Then the photos move to the visits and the document is issued; each of these is repeated by repeating
 * the acceptance, whose sub-commands replay.
 */
async function accept(settings: DataSettings, instance: string, token: string, input: Input): Promise<IntakeAcceptResult> {
  const command = acceptInput(input), step = (name: string) => derivedCommand(command.commandId, name);
  sweep(settings, instance, token);
  const payPermission: AccessPermission = command.plan.choice === 'paid' ? 'payments:confirm' : 'documents:issue';
  const accepted = transaction(settings, instance, token, true, ['orders:update', 'orders:register', 'assets:select', 'pickup:place', 'pricing:write', 'pricing:accept', payPermission], ({ db, connection, now }) => {
    const orders = createOrderWorkspace(settings, { runtimeInstanceId: instance, now: () => now }, connection);
    const pricing = createOrderPricing(settings, { runtimeInstanceId: instance, now: () => now }, connection);
    let row = orderRepository.orderRow(db, command.orderId);
    if (row.kind !== 'B2C') fail('NOT_AVAILABLE');
    const customer = customerOf(db, row.account_id);
    if (row.lifecycle === 'Draft') {
      if (row.version !== command.expectedVersion) fail('CONFLICT');
      const composition = orderRepository.items(db, row.id);
      if (!composition.length || composition.some(item => item.unit !== 'pair' || item.mode === 'group')) fail('NOT_AVAILABLE');
      if (Object.keys(command.shelves).length !== composition.length || composition.some(item => !command.shelves[item.id] || !command.services[item.id])) fail('INVALID_INPUT');
      const occupied = occupancy(db), capacity = readSetting(db, 'shelves.capacity') as ShelfCapacity, demand: Record<string, number> = {};
      for (const shelf of Object.values(command.shelves)) demand[shelf.toUpperCase()] = (demand[shelf.toUpperCase()] ?? 0) + 1;
      for (const [shelf, pairs] of Object.entries(demand)) if (!shelfHasRoom(shelf, pairs, occupied, capacity)) fail('SHELF_FULL');
      const due = dueAt(now, calendarSettings(db), readSetting(db, 'intake.service-days') as number);
      let version = row.version;
      for (const item of composition.map(orderRepository.itemView)) {
        if (item.dueDate === due.date) continue;
        const { id: itemId, mode, unit, quantity, assetId, identityConfirmed, category, description, brand, model, size, color, material, identifyingMarks, conditionNote, observations } = item;
        version = orders.updateItem(token, { id: row.id, expectedVersion: version, commandId: step('due:' + itemId), itemId, mode, unit, quantity, assetId: mode === 'existing' ? assetId : null, identityConfirmed,
          category, description, brand, model, size, color, material, identifyingMarks, defects: item.defects ?? [], conditionNote, observations, dueDate: due.date }).version;
      }
      const review = orders.reviewOrder(token, { id: row.id });
      orders.registerOrder(token, { id: row.id, expectedVersion: review.versions.order, expectedCustomerVersion: review.versions.customer, reviewDigest: review.reviewDigest, intakeShelves: command.shelves, commandId: step('register') });
      row = orderRepository.orderRow(db, row.id);
    }
    if (row.lifecycle === 'Registered') {
      let draftVersion = pricing.createCommercialDraft(token, { commandId: step('draft'), orderId: row.id, expectedOrderVersion: row.version }).version;
      const covered = new Set(many<{ item: string }>(db, 'SELECT DISTINCT order_item_id item FROM commercial_lines WHERE order_id=?', row.id).map(line => line.item));
      for (const item of orderRepository.items(db, row.id)) {
        if (covered.has(item.id)) continue;
        const selections = (command.services[item.id] ?? fail('INVALID_INPUT')).map(priceVersionId => {
          const price = one<{ serviceId: string }>(db, 'SELECT service_id serviceId FROM service_price_versions WHERE id=?', priceVersionId) ?? fail('PRICE_CHANGED');
          return { serviceId: price.serviceId, priceVersionId };
        });
        draftVersion = pricing.addSelection(token, { commandId: step('lines:' + item.id), orderId: row.id, expectedVersion: draftVersion, orderItemId: item.id, selections }).version;
      }
      const review = pricing.reviewPricing(token, { orderId: row.id });
      if (review.pricing.calculation?.grossCents !== command.gross) fail('PRICE_CHANGED');
      pricing.acceptPricing(token, { commandId: step('accept'), orderId: row.id, expectedVersion: review.draftVersion, expectedOrderVersion: review.orderVersion, reviewDigest: review.reviewDigest,
        agreementMethod: 'in_person', agreementParty: customer.displayName, agreementBasis: 'Annahme am Tresen (F65)', agreementConfirmed: true });
      row = orderRepository.orderRow(db, row.id);
    }
    if (row.lifecycle === 'Draft' || row.lifecycle === 'Registered') fail('CONFLICT');
    const snapshot = JSON.parse(one<{ json: string }>(db, 'SELECT snapshot_json json FROM commercial_acceptances WHERE order_id=?', row.id)?.json ?? fail('CONFLICT')) as { calculation: { grossCents: number }; items: { dueDate: string | null }[] };
    const lots = many<{ itemId: string; visitId: string; asset: string | null; tag: string | null }>(db, `SELECT w.order_item_id itemId,w.id visitId,a.display_number asset,t.code tag
      FROM work_lots w JOIN order_items i ON i.id=w.order_item_id LEFT JOIN assets a ON a.id=w.asset_id LEFT JOIN pickup_tags t ON t.root_id=w.id AND t.part=0
      WHERE w.order_id=? ORDER BY i.position`, row.id);
    const registeredAt = row.registered_at ?? now, due = dueAt(registeredAt, calendarSettings(db), readSetting(db, 'intake.service-days', registeredAt) as number);
    return { orderId: row.id, orderNumber: row.display_number!, gross: snapshot.calculation.grossCents, lots, due: { date: snapshot.items[0]?.dueDate ?? due.date, minutes: due.minutes } };
  });
  // Step 2: staged photos become "before" photos of their visits; a photo copied once replays as a duplicate.
  let photos: IntakeAcceptResult['photos'] = 'done';
  const staged = listPhotos(settings, command.orderId);
  for (const photo of staged) {
    const visit = accepted.lots.find(lot => lot.itemId === photo.itemId);
    try {
      if (!visit) throw new Error('NO_VISIT');
      await uploadPhoto(settings, instance, token, { visitId: visit.visitId, commandId: photo.id, stage: 'before', angle: 'overall', caption: '', replaces: null, reason: '' }, readStaged(settings, command.orderId, photo.id, 'original'));
    } catch { photos = 'failed'; }
  }
  if (staged.length && photos === 'done') transaction(settings, instance, token, true, [], ({ db, actor, now }) => discardAndJournal(settings, db, actor, command.orderId, 'accepted', now));
  // Step 3: the reception document, as the desk issues it today (owner decision 13.12.2026, answer 4).
  let document: IntakeAcceptResult['document'];
  const documentId = step('document');
  try {
    await receptionDocuments(settings, instance, token, { action: 'issue', orderId: command.orderId, commandId: documentId, version: 0, choice: command.plan.choice, locale: command.locale,
      amount: command.plan.choice === 'paid' ? accepted.gross : 0, source: command.plan.choice === 'paid' ? command.plan.source : null, reference: '', confirmed: command.plan.choice === 'paid' });
    const number = transaction(settings, instance, token, false, ['documents:issue'], ({ db }) => one<{ number: string }>(db, 'SELECT number FROM reception_documents WHERE id=?', documentId)?.number);
    document = number ? { number } : 'failed';
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
    document = code === 'NOT_READY' ? 'not-ready' : code === 'INVALID_TARGET' ? 'address-required' : 'failed';
  }
  return { orderId: accepted.orderId, orderNumber: accepted.orderNumber, assets: accepted.lots.map(lot => lot.asset).filter((value): value is string => !!value),
    tags: accepted.lots.map(lot => lot.tag).filter((value): value is string => !!value), grossCents: accepted.gross, due: accepted.due, photos, document };
}

export function intakeAction(settings: DataSettings, instance: string, token: string, input: Input) {
  switch (input.action) {
    case 'context': keys(input, ['action']); return context(settings, instance, token);
    case 'draft': return draft(settings, instance, token, input);
    case 'save': return save(settings, instance, token, input);
    case 'scan': return scan(settings, instance, token, input);
    case 'cancel': return cancel(settings, instance, token, input);
    case 'discard-photo': return discardOne(settings, instance, token, input);
    case 'accept': return accept(settings, instance, token, input);
    default: return fail('INVALID_INPUT');
  }
}
export type { RateSize };
