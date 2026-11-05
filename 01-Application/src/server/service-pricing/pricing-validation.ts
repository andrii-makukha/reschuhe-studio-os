import type { CustomerKind } from '@/customer-workspace/customer-contract';
import type { OrderUnit } from '@/order-workspace/order-contract';
import { PRICING_LIMITS, PRICING_MAX_OFFSET, PRICING_MAX_PAGE_LIMIT, PRICING_PAGE_LIMIT, type PriceBasis, type PricingErrorCode, type PricingPagination, type ServiceFields } from '@/service-pricing/pricing-contract';
import { PricingError } from './pricing-error';
export function fail(code: PricingErrorCode): never { throw new PricingError(code); }
export function keys(input: object, allowed: readonly string[]) { if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !allowed.includes(key))) fail('INVALID_INPUT'); }
export function text(value: unknown, maximum: number, required = false): string | null { if (value === undefined || value === null || value === '') { if (required) fail('INVALID_INPUT'); return null; } if (typeof value !== 'string' || value.length > maximum || Array.from(value).some(character=>{const code=character.codePointAt(0)!;return code===127||code<32&&![9,10,13].includes(code);})) fail('INVALID_INPUT'); const normalized = value.trim(); if (!normalized) { if (required) fail('INVALID_INPUT'); return null; } return normalized; }
export function id(value: unknown): string { if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) fail('INVALID_INPUT'); return value.toLowerCase(); }
export function optionalId(value: unknown): string | null { return value === undefined || value === null || value === '' ? null : id(value); }
export function version(value: unknown, minimum = 1): number { if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum) fail('INVALID_INPUT'); return value; }
export function code(value: unknown): string { const result = text(value, PRICING_LIMITS.code, true)!.toUpperCase(); if (!/^[A-Z0-9][A-Z0-9_-]*$/.test(result)) fail('INVALID_INPUT'); return result; }
export function flag(value: unknown): boolean { if (typeof value !== 'boolean') fail('INVALID_INPUT'); return value; }
export function basis(value: unknown): PriceBasis { if (value !== 'NET' && value !== 'GROSS') fail('INVALID_INPUT'); return value; }
export function unit(value: unknown): OrderUnit { if (value !== 'pair' && value !== 'piece') fail('INVALID_INPUT'); return value; }
export function kind(value: unknown): CustomerKind { if (value !== 'B2C' && value !== 'B2B') fail('INVALID_INPUT'); return value; }
export const serviceFields = ['nameDe','nameRu','descriptionDe','descriptionRu','direction','units','categories','status'] as const;
export function service(input: ServiceFields) {
 if (!['cleaning','care','drying','disinfection','protection'].includes(input.direction) || !['active','archived'].includes(input.status)) fail('INVALID_INPUT');
 if (!Array.isArray(input.units) || !input.units.length || input.units.length > 2 || new Set(input.units).size !== input.units.length) fail('INVALID_INPUT');
 const units = input.units.map(unit).sort();
 if (!Array.isArray(input.categories) || input.categories.length > PRICING_LIMITS.categories) fail('INVALID_INPUT');
 const categories = input.categories.map(item => text(item, 80, true)!).sort(); if (new Set(categories).size !== categories.length) fail('INVALID_INPUT');
 return { nameDe:text(input.nameDe,PRICING_LIMITS.name,true)!,nameRu:text(input.nameRu,PRICING_LIMITS.name,true)!,descriptionDe:text(input.descriptionDe,PRICING_LIMITS.description),descriptionRu:text(input.descriptionRu,PRICING_LIMITS.description),direction:input.direction,units,categories,status:input.status };
}
export function page(input: PricingPagination) { const limit = input.limit === undefined ? PRICING_PAGE_LIMIT : version(input.limit), offset = input.offset === undefined ? 0 : version(input.offset,0); if (limit > PRICING_MAX_PAGE_LIMIT || offset > PRICING_MAX_OFFSET) fail('INVALID_INPUT'); return {limit,offset}; }
export function digest(value: unknown): string { if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) fail('INVALID_INPUT'); return value; }
