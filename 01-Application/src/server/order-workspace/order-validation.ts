import 'server-only';
import {isDefectZone,isDefectSide,isDefectKind,maxVisitDefects,type VisitDefect} from '@/order-workspace/defect-location';
import { ORDER_FIELD_LIMITS, ORDER_MAX_ITEMS, ORDER_MAX_QUANTITY, ORDER_MAX_OFFSET, ORDER_MAX_PAGE_LIMIT, ORDER_PAGE_LIMIT, type OrderItemFieldsInput, type OrderListFilter } from '@/order-workspace/order-contract';
import * as customer from '../customer-workspace/customer-validation';
import { OrderError } from './order-error';
export function fail(code: ConstructorParameters<typeof OrderError>[0]): never { throw new OrderError(code); }
function checked<T>(action: () => T): T { try { return action(); } catch { return fail('INVALID_INPUT'); } }
export function keys(value: unknown, allowed: readonly string[]): asserts value is Record<string, unknown> { if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key))) fail('INVALID_INPUT'); }
export const id = (value: unknown) => checked(() => customer.id(value));
export const optionalId = (value: unknown) => checked(() => customer.optionalId(value));
export const version = (value: unknown) => checked(() => customer.version(value));
export const text = (value: unknown, max: number, required = false) => checked(() => customer.text(value,max,required));
export const kind = (value: unknown) => checked(() => customer.kind(value));
export const itemKeys = ['mode','unit','quantity','assetId','identityConfirmed','category','description','brand','model','size','color','material','identifyingMarks','defectZone','defectSide','defects','conditionNote','observations','dueDate'];
export function page(input: { limit?: unknown; offset?: unknown }) {
 const limit = input.limit ?? ORDER_PAGE_LIMIT, offset = input.offset ?? 0;
 if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > ORDER_MAX_PAGE_LIMIT || typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset > ORDER_MAX_OFFSET) fail('INVALID_INPUT');
 return { limit, offset };
}
export function dueDate(value: unknown): string | null {
 if (value === undefined || value === null || value === '') return null;
 if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return fail('INVALID_INPUT');
 const year=Number(value.slice(0,4)), month=Number(value.slice(5,7)), day=Number(value.slice(8,10));
 if (year < 1900 || year > 9999 || month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year,month,0)).getUTCDate()) return fail('INVALID_INPUT');
 return value;
}
export function lifecycle(value: unknown): OrderListFilter { return value === undefined ? 'all' : value === 'all' || value === 'Draft' || value === 'Registered' || value === 'Accepted' || value === 'HandedOver' || value === 'CancelledIntake' ? value : fail('INVALID_INPUT'); }
function legacyLocation(input:Record<string,unknown>) {
 if (!Object.hasOwn(input,'defectZone') && !Object.hasOwn(input,'defectSide')) return {};
 if (input.defectZone===null && input.defectSide===null) return {defectZone:null,defectSide:null};
 if (!isDefectZone(input.defectZone) || !isDefectSide(input.defectSide)) return fail('INVALID_INPUT');
 return {defectZone:input.defectZone,defectSide:input.defectSide};
}
export function defectFields(input:Record<string,unknown>): ReturnType<typeof legacyLocation> & {defects?:VisitDefect[]} {
 const location=legacyLocation(input);
 if (!Object.hasOwn(input,'defects')) return location;
 if (!Array.isArray(input.defects) || input.defects.length>maxVisitDefects) return fail('INVALID_INPUT');
 const defects:VisitDefect[]=input.defects.map((entry:unknown)=>{
   keys(entry,['kind','zone','side']);
   const {kind,zone,side}=entry;
   if (!isDefectKind(kind) || !isDefectZone(zone) || !isDefectSide(side)) return fail('INVALID_INPUT');
   return {kind,zone,side};
 });
 return {...location,defects};
}
export function item(input: Record<string,unknown>) {
 const mode = input.mode === 'new' || input.mode === 'existing' || input.mode === 'group' ? input.mode : fail('INVALID_INPUT');
 const unit = input.unit === 'pair' || input.unit === 'piece' ? input.unit : fail('INVALID_INPUT');
 const quantity = input.quantity;
 if (typeof quantity !== 'number' || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > ORDER_MAX_QUANTITY || (mode !== 'group' && quantity !== 1)) fail('INVALID_INPUT');
 const assetId = optionalId(input.assetId), identityConfirmed = input.identityConfirmed === undefined ? false : checked(() => customer.bool(input.identityConfirmed));
 if ((mode === 'existing') !== (assetId !== null) || (mode === 'existing' && !identityConfirmed) || (mode !== 'existing' && identityConfirmed)) fail('INVALID_INPUT');
 const location = defectFields(input);
 return { ...location, mode, unit, quantity, assetId, identityConfirmed, category: text(input.category,ORDER_FIELD_LIMITS.category,true)!, description: text(input.description,ORDER_FIELD_LIMITS.description,true)!, brand: text(input.brand,200), model: text(input.model,200), size: text(input.size,200), color: text(input.color,200), material: text(input.material,200), identifyingMarks: text(input.identifyingMarks,200), conditionNote: text(input.conditionNote,2000), observations: text(input.observations,2000), dueDate: dueDate(input.dueDate) } satisfies OrderItemFieldsInput;
}
export function metadata(input: Record<string,unknown>) { return { contactId: optionalId(input.contactId), unitId: optionalId(input.unitId), notes: text(input.notes,2000) }; }
export function metadataPatch(input: Record<string,unknown>) {
 const result: Partial<ReturnType<typeof metadata>> = {};
 for (const field of ['contactId','unitId','notes'] as const) if (Object.hasOwn(input,field) && input[field] !== undefined) Object.assign(result,{[field]:field === 'notes' ? text(input[field],2000) : optionalId(input[field])});
 if (!Object.keys(result).length) fail('INVALID_INPUT');
 return result;
}
export function digest(value: unknown): string { return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) ? value : fail('INVALID_INPUT'); }
export function assertItemCount(count: number) { if (count >= ORDER_MAX_ITEMS) fail('LIMIT_REACHED'); }
