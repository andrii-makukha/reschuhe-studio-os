import type { Dictionary } from '@/localization/dictionaries/german';
import { validShelf, type Shelf } from './pickup-contract';

function numberedShelves(zone: string, count: number) {
  return Array.from({length: count}, (_, i) => zone + '-' + String(i + 1).padStart(2, '0'));
}

export const shelfZones = [
  {id: 'A', label: 'shelfStandard', location: 'shelfLeft', numbers: numberedShelves('A', 15)},
  {id: 'B', label: 'shelfOversized', location: 'shelfBehind', numbers: numberedShelves('B', 16)},
] as const;

export function zoneOf(number: string | null) {
  return number ? shelfZones.find(zone => zone.numbers.includes(number)) : undefined;
}

export function validShelfChoice(value: string) {
  return validShelf(value) || !!zoneOf(value);
}

export function shelfDescription(shelf: Shelf, messages: Dictionary) {
  const zone = zoneOf(shelf.name);
  return zone ? shelf.name + ' · ' + messages[zone.location] : [shelf.code, shelf.name].filter(Boolean).join(' · ');
}
