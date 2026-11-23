import { zoneOf, shelfZones } from '@/pickup/reception-shelves';
import type { Shelf } from '@/pickup/pickup-contract';
import { one, type Sqlite } from '../customer-workspace/customer-repository';

export function shelfDirectory(stored: Shelf[], query: string) {
  const known = new Map(stored.map(shelf => [shelf.name, shelf]));
  const fixed = shelfZones.flatMap(zone => zone.numbers
    .filter(number => number.toLowerCase().includes(query) || known.has(number))
    .map(number => known.get(number) ?? {code: number, name: number}));
  return [...fixed, ...stored.filter(shelf => !zoneOf(shelf.name))];
}

// Called inside the authorized placement transaction. Browsing never writes a shelf.
export function resolveShelf(db: Sqlite, value: string, actor: string, now: number) {
  type Location = {id: number; code: string};
  if (!zoneOf(value)) return one<Location>(db, 'SELECT id,code FROM pickup_locations WHERE code=?', value);
  return one<Location>(db, 'SELECT id,code FROM pickup_locations WHERE name=? COLLATE NOCASE', value)
    ?? one<Location>(db, 'INSERT INTO pickup_locations(name,actor_id,created_at) VALUES(?,?,?) RETURNING id,code', value, actor, now);
}
