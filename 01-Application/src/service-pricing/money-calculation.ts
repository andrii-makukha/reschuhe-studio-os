import { CALCULATION_POLICY_VERSION, type MoneyCalculation, type MoneyLineInput, type MoneyLineResult, type TaxGroup } from './pricing-contract';
export class MoneyError extends Error { constructor(readonly code: 'INVALID_MONEY' | 'MONEY_OVERFLOW') { super(code); this.name = 'MoneyError'; } }
const MAX = BigInt(Number.MAX_SAFE_INTEGER);
function integer(value: number, minimum = 0, maximum = Number.MAX_SAFE_INTEGER) { if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new MoneyError('INVALID_MONEY'); return BigInt(value); }
function safe(value: bigint): number { if (value < 0n || value > MAX) throw new MoneyError('MONEY_OVERFLOW'); return Number(value); }
/** Comma or dot is the decimal separator; internal grouping, exponent and fractional cents are rejected. */
export function parseMoneyInput(input: string): number {
 if (typeof input !== 'string') throw new MoneyError('INVALID_MONEY');
 const text = input.trim(); if (text.length > 32 || !/^\d+(?:[,.]\d{1,2})?$/.test(text)) throw new MoneyError('INVALID_MONEY');
 const [whole, fraction = ''] = text.split(/[,.]/); return safe(BigInt(whole!) * 100n + BigInt(fraction.padEnd(2, '0')));
}
export function parseRateInput(input: string): number { const rate = parseMoneyInput(input); if (rate > 10_000) throw new MoneyError('INVALID_MONEY'); return rate; }
/** Nonnegative integer rational rounded once at half a cent, away from zero. */
export function roundHalfUp(numerator: bigint, denominator: bigint): bigint { if (numerator < 0n || denominator <= 0n) throw new MoneyError('INVALID_MONEY'); return (numerator * 2n + denominator) / (denominator * 2n); }
export function calculateMoneyLine(input: MoneyLineInput): MoneyLineResult {
 const amount = integer(input.unitPriceCents), quantity = integer(input.quantity, 1, 10_000), rate = integer(input.rateBps, 0, 10_000);
 if (input.basis !== 'NET' && input.basis !== 'GROSS') throw new MoneyError('INVALID_MONEY');
 let base = amount * quantity; safe(base);
 if (input.familyPrice) {
  const share = integer(input.familyPrice.lineCents);
  if (input.basis !== 'GROSS' || share > base) throw new MoneyError('INVALID_MONEY');
  base = share;
 }
 const tax = roundHalfUp(base * rate, input.basis === 'NET' ? 10_000n : 10_000n + rate);
 const net = input.basis === 'NET' ? base : base - tax, gross = input.basis === 'GROSS' ? base : base + tax;
 return { ...input, netCents: safe(net), taxCents: safe(tax), grossCents: safe(gross) };
}
export function calculateMoney(input: readonly MoneyLineInput[]): MoneyCalculation {
 const lines = input.map(calculateMoneyLine), groups = new Map<number, TaxGroup>(); let net = 0n, tax = 0n, gross = 0n;
 for (const line of lines) {
  net += BigInt(line.netCents); tax += BigInt(line.taxCents); gross += BigInt(line.grossCents);
  const group = groups.get(line.rateBps); groups.set(line.rateBps, { rateBps: line.rateBps, netCents: safe(BigInt(group?.netCents ?? 0) + BigInt(line.netCents)), taxCents: safe(BigInt(group?.taxCents ?? 0) + BigInt(line.taxCents)), grossCents: safe(BigInt(group?.grossCents ?? 0) + BigInt(line.grossCents)) });
 }
 return { currency: 'EUR', policyVersion: CALCULATION_POLICY_VERSION, lines, taxGroups: [...groups.values()].sort((a, b) => a.rateBps - b.rateBps), netCents: safe(net), taxCents: safe(tax), grossCents: safe(gross) };
}
