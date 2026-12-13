import { shelfZones } from "@/pickup/reception-shelves";
import { berlinDate } from "@/shifts/berlin-calendar";
import { berlinInstant, dayRule, wallMinutes, type CalendarSettings } from "@/shifts/work-calendar";
import { shoeTypes } from "@/order-workspace/shoe-presets";

/**
 * S11 / F65 (owner decisions 13.12.2026): the rules the one-screen intake proposes. Every number is a studio setting
 * (F73); these functions only apply them, so the screen and the server propose the same due time, rate and shelf.
 */

export const rateSizes = ["S", "M", "L"] as const;
export type RateSize = (typeof rateSizes)[number];
export const rateCodes: Readonly<Record<RateSize, string>> = { S: "RS_SHOE_S", M: "RS_SHOE_M", L: "RS_SHOE_L" };
export const extraCodes = ["RS_PROTECT", "RS_INTENSIVE", "RS_WHITE_SOLE"] as const;

/** Setting `intake.rate-by-type`: the suggested rate of each shoe type, and the largest EU size suggested as S. */
export interface RateMap { readonly types: Readonly<Record<string, RateSize>>; readonly childMaxSize: number }
export const defaultRateMap: RateMap = {
  types: Object.fromEntries(shoeTypes.map(type => [type.key, ["ankle", "boots", "hiking"].includes(type.key) ? "L" : "M"])) as Record<string, RateSize>,
  childMaxSize: 30,
};
export function validRateMap(value: unknown): value is RateMap {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const map = value as Record<string, unknown>;
  if (Object.keys(map).sort().join() !== "childMaxSize,types") return false;
  if (typeof map.childMaxSize !== "number" || !Number.isInteger(map.childMaxSize * 2) || map.childMaxSize < 16 || map.childMaxSize > 40) return false;
  const types = map.types;
  if (!types || typeof types !== "object" || Array.isArray(types)) return false;
  const entries = Object.entries(types);
  return entries.length === shoeTypes.length && entries.every(([key, rate]) => shoeTypes.some(type => type.key === key) && rateSizes.includes(rate as RateSize));
}

/** Setting `shelves.capacity`: pairs per shelf, a default and the shelves that differ from it. */
export interface ShelfCapacity { readonly standard: number; readonly shelves: Readonly<Record<string, number>> }
export const defaultShelfCapacity: ShelfCapacity = { standard: 4, shelves: {} };
export const MAX_SHELF_PAIRS = 50;
const capacityNumber = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_SHELF_PAIRS;
export function validShelfCapacity(value: unknown): value is ShelfCapacity {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const capacity = value as Record<string, unknown>;
  if (Object.keys(capacity).sort().join() !== "shelves,standard" || !capacityNumber(capacity.standard) || capacity.standard === 0) return false;
  const shelves = capacity.shelves;
  if (!shelves || typeof shelves !== "object" || Array.isArray(shelves)) return false;
  const entries = Object.entries(shelves);
  return entries.length <= 200 && entries.every(([name, pairs]) => /^[A-Z]-\d{2}$/.test(name) && shelfZones.some(zone => (zone.numbers as readonly string[]).includes(name)) && capacityNumber(pairs));
}
export const shelfLimit = (capacity: ShelfCapacity, shelf: string) => capacity.shelves[shelf] ?? capacity.standard;

/** EU size as a number ("EU 42", "42", "38,5"); null when the size is not an EU size. */
export function euSize(size: string | null | undefined): number | null {
  const match = /^(?:EU\s*)?(\d+(?:[.,]\d+)?)$/i.exec((size ?? "").trim());
  return match ? Number(match[1]!.replace(",", ".")) : null;
}
/** The rate the screen proposes; the employee changes it with one touch. */
export function suggestedRate(type: string, size: string | null, map: RateMap): RateSize | null {
  if (!type) return null;
  const eu = euSize(size);
  if (eu !== null && eu <= map.childMaxSize) return "S";
  return map.types[type] ?? "M";
}

/** High shoes (rate L) go behind the counter (zone B), the others to the left (zone A) — owner decision 13.12.2026. */
export const zoneForRate = (rate: RateSize | null) => rate === "L" ? "B" : "A";

/**
 * The shelf proposed for the pairs of one order in one zone: all pairs together when one shelf has room for them,
 * an empty shelf first, then the least occupied; a shelf without room is never proposed. Null when the zone is full.
 */
export function suggestedShelf(zone: "A" | "B", pairs: number, occupied: Readonly<Record<string, number>>, capacity: ShelfCapacity, taken: Readonly<Record<string, number>> = {}): string | null {
  const numbers = shelfZones.find(entry => entry.id === zone)?.numbers ?? [];
  const room = (shelf: string) => shelfLimit(capacity, shelf) - (occupied[shelf] ?? 0) - (taken[shelf] ?? 0);
  const candidates = numbers.filter(shelf => room(shelf) >= Math.max(1, pairs));
  if (!candidates.length) return null;
  const used = (shelf: string) => (occupied[shelf] ?? 0) + (taken[shelf] ?? 0);
  return [...candidates].sort((a, b) => Number(used(a) > 0) - Number(used(b) > 0) || used(a) - used(b) || a.localeCompare(b))[0]!;
}
export const shelfHasRoom = (shelf: string, pairs: number, occupied: Readonly<Record<string, number>>, capacity: ShelfCapacity) =>
  shelfLimit(capacity, shelf) - (occupied[shelf] ?? 0) >= pairs;

/**
 * Due time (owner decision 13.12.2026): the n-th next working day at the same wall time, but not later than that
 * day's closing and not before its opening. Returns the Berlin date and the minutes after midnight.
 */
export function dueAt(now: number, calendar: CalendarSettings, serviceDays: number): { date: string; minutes: number; instant: number } {
  let date = berlinDate(now), found = 0;
  const minutes = wallMinutes(now);
  for (let step = 0; step < 400 && found < serviceDays; step++) {
    date = new Date(Date.parse(date + "T12:00:00Z") + 86_400_000).toISOString().slice(0, 10);
    if (dayRule(date, calendar).kind === "workday") found++;
  }
  const rule = dayRule(date, calendar);
  const at = rule.kind === "workday" ? Math.min(Math.max(minutes, rule.start), rule.end) : minutes;
  return { date, minutes: at, instant: berlinInstant(date, at) };
}
