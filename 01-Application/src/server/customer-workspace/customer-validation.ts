import 'server-only';
import { CUSTOMER_MAX_OFFSET, CUSTOMER_MAX_PAGE_LIMIT, CUSTOMER_PAGE_LIMIT, type CustomerAddress, type CustomerKind, type CustomerSort, type CustomerStatusFilter } from '@/customer-workspace/customer-contract';
import { CustomerError } from './customer-error';
export const invalid = (): never => { throw new CustomerError('INVALID_INPUT'); };
export function keys(value: unknown, allowed: readonly string[]): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key))) invalid();
}
export function text(value: unknown, max: number, required = false, trim = true): string | null {
  if (value === undefined || value === null) return required ? invalid() : null;
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > max * 4) return invalid();
  const characters = Array.from(value);
  if (characters.length > max || characters.some(character => { const point = character.codePointAt(0)!; return point < 32 || point === 127 || (point >= 0xd800 && point <= 0xdfff); })) return invalid();
  if (!value.trim()) return required ? invalid() : null;
  return trim ? value.trim() : value;
}
export function id(value: unknown): string { return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value) ? value.toLowerCase() : invalid(); }
export function optionalId(value: unknown): string | null { return value === undefined || value === null || value === '' ? null : id(value); }
export function version(value: unknown): number { return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : invalid(); }
export function bool(value: unknown): boolean { return typeof value === 'boolean' ? value : invalid(); }
export function kind(value: unknown): CustomerKind { return value === 'B2C' || value === 'B2B' ? value : invalid(); }
export function status(value: unknown): CustomerStatusFilter { return value === undefined ? 'active' : value === 'active' || value === 'archived' || value === 'all' ? value : invalid(); }
export function sort(value: unknown): CustomerSort { return value === undefined ? 'number-desc' : value === 'number-desc' || value === 'number-asc' || value === 'name-asc' || value === 'updated-desc' ? value : invalid(); }
export function page(input: { limit?: unknown; offset?: unknown }) {
  const limit = input.limit ?? CUSTOMER_PAGE_LIMIT, offset = input.offset ?? 0;
  if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > CUSTOMER_MAX_PAGE_LIMIT
    || typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset > CUSTOMER_MAX_OFFSET) return invalid();
  return { limit, offset };
}
/** Search representations never replace the original display fields or establish identity. */
export function searchKey(value: string): string { return value.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/ß/gu, 'ss').replace(/\s+/gu, ' ').trim(); }
export function phoneKey(value: string | null): string | null {
  if (!value) return null;
  const digits: string[] = [];
  for (const character of value.normalize('NFKC')) {
    if (!/\p{Nd}/u.test(character)) continue;
    const point = character.codePointAt(0)!;
    let start = point;
    while (start > 0 && /\p{Nd}/u.test(String.fromCodePoint(start - 1))) start -= 1;
    digits.push(String((point - start) % 10));
  }
  return digits.join('') || null;
}
export function phone(value: unknown): string | null {
  const raw = text(value, 80, false, false);
  return raw !== null && (phoneKey(raw)?.length ?? 0) < 3 ? invalid() : raw;
}
export function email(value: unknown): string | null {
  const raw = text(value, 254, false, false);
  if (raw !== null && !/^[^\s@<>"\\]+@[^\s@<>"\\]+\.[^\s@<>"\\]+$/u.test(raw.trim())) return invalid();
  return raw;
}
export function emailKey(value: string | null): string | null { return value === null ? null : value.normalize('NFKC').trim().toLowerCase(); }
export function address(value: unknown): CustomerAddress | null {
  if (value === undefined || value === null) return null;
  keys(value, ['street', 'houseNumber', 'addressExtra', 'postalCode', 'city', 'countryCode']);
  const country = text(value.countryCode, 2)?.toUpperCase() ?? null;
  if (country !== null && !/^[A-Z]{2}$/.test(country)) return invalid();
  const normalized: CustomerAddress = { street: text(value.street, 160), houseNumber: text(value.houseNumber, 32), addressExtra: text(value.addressExtra, 160), postalCode: text(value.postalCode, 32), city: text(value.city, 120), countryCode: country };
  return Object.values(normalized).some(field => field !== null) ? normalized : null;
}
export const commonFields = ['displayName', 'phone', 'email', 'address'] as const;
export function common(input: Record<string, unknown>) { return { displayName: text(input.displayName, 200, true)!, phone: phone(input.phone), email: email(input.email), address: address(input.address) }; }
export function privateFields(input: Record<string, unknown>) { return { ...common(input), firstName: text(input.firstName, 100), lastName: text(input.lastName, 100) }; }
export function organizationFields(input: Record<string, unknown>) { return { ...common(input), legalName: text(input.legalName, 200), tradingName: text(input.tradingName, 200) }; }
export function contactFields(input: Record<string, unknown>) { return { displayName: text(input.displayName, 200, true)!, firstName: text(input.firstName, 100), lastName: text(input.lastName, 100), roleLabel: text(input.roleLabel, 160), phone: phone(input.phone), email: email(input.email), unitId: optionalId(input.unitId), isPrimary: bool(input.isPrimary) }; }

export function normalizedPatch(input: Record<string, unknown>, validators: Record<string, (value: unknown) => unknown>): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const [field, normalize] of Object.entries(validators)) if (Object.hasOwn(input, field) && input[field] !== undefined) patch[field] = normalize(input[field]);
  if (Object.keys(patch).length === 0) return invalid();
  return patch;
}
function addressPatch(value: unknown): Partial<CustomerAddress> | null {
  if (value === null) return null;
  keys(value, ['street', 'houseNumber', 'addressExtra', 'postalCode', 'city', 'countryCode']);
  const validators = { street: (field: unknown) => text(field, 160), houseNumber: (field: unknown) => text(field, 32), addressExtra: (field: unknown) => text(field, 160), postalCode: (field: unknown) => text(field, 32), city: (field: unknown) => text(field, 120), countryCode: (field: unknown) => { const normalized = text(field,2)?.toUpperCase() ?? null; return normalized === null || /^[A-Z]{2}$/.test(normalized) ? normalized : invalid(); } };
  const patch: Partial<CustomerAddress> = {};
  for (const field of Object.keys(validators) as (keyof typeof validators)[]) if (Object.hasOwn(value,field) && value[field] !== undefined) Object.assign(patch,{[field]:validators[field](value[field])});
  return patch;
}
const commonValidators = { displayName: (value: unknown) => text(value,200,true), phone, email, address: addressPatch };
export function privatePatch(input: Record<string,unknown>) { return normalizedPatch(input,{...commonValidators,firstName:(value:unknown)=>text(value,100),lastName:(value:unknown)=>text(value,100)}); }
export function organizationPatch(input: Record<string,unknown>) { return normalizedPatch(input,{...commonValidators,legalName:(value:unknown)=>text(value,200),tradingName:(value:unknown)=>text(value,200)}); }
export function contactPatch(input: Record<string,unknown>) { return normalizedPatch(input,{displayName:(value:unknown)=>text(value,200,true),firstName:(value:unknown)=>text(value,100),lastName:(value:unknown)=>text(value,100),roleLabel:(value:unknown)=>text(value,160),phone,email,unitId:optionalId,isPrimary:bool}); }
export function unitPatch(input: Record<string,unknown>) { return normalizedPatch(input,{name:(value:unknown)=>text(value,200,true),parentId:optionalId}); }
export function applyAddressPatch(current: CustomerAddress | null, patch: unknown): CustomerAddress | null {
  if (patch === null) return null;
  return address({ street:null,houseNumber:null,addressExtra:null,postalCode:null,city:null,countryCode:null,...current,...patch as Partial<CustomerAddress> });
}
