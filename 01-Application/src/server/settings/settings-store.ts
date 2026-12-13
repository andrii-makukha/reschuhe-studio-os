import 'server-only';
import type { RegisterChannel } from '@/accounting-register/contract';
import {
  defaultPreferences, menuPreferences, settingDefinition, studioSettings, themePreferences, validSettingValue, writeScope,
  type AbsencesSetting, type DeputiesSetting, type EmployeePreferences, type ProfileTiles, type SettingDefinition, type SettingKey, type SettingScope, type SettingValue, type SettingView,
} from '@/settings/settings-registry';
import type { Sqlite } from '../customer-workspace/customer-repository';
import { fail, uuid } from '../processing/lot-request';

/** This database belongs to one studio (ADR-multi-studio); Rosenheim is 'main'. */
export const STUDIO_ID = 'main';

interface SettingRow { version: number; value_json: string | null; actor_id: string; changed_at: number; command_id: string; name: string }

function hasSettings(db: Sqlite) {
  return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='setting_values'").get();
}
function rows(db: Sqlite, scope: SettingScope, key: string) {
  return db.prepare<[string, string, string], SettingRow>(`SELECT s.version,s.value_json,s.actor_id,s.changed_at,s.command_id,a.display_name name
    FROM setting_values s JOIN employee_accounts a ON a.id=s.actor_id WHERE s.studio_id=? AND s.scope=? AND s.key=? ORDER BY s.version`).all(STUDIO_ID, scope, key);
}
const parse = (json: string | null): SettingValue | null => json === null ? null : JSON.parse(json) as SettingValue;

/** The value in effect and where it comes from: studio (when the level allows it), then network, then the default. */
function effective(db: Sqlite, definition: SettingDefinition, at = Infinity) {
  if (hasSettings(db)) {
    const order: SettingScope[] = definition.level === 'network' ? ['network'] : definition.level === 'studio' ? ['studio'] : ['studio', 'network'];
    for (const scope of order) {
      const value = parse(rows(db, scope, definition.key).filter(row => row.changed_at <= at).at(-1)?.value_json ?? null);
      // A stored value outside the limits of this version of the application is not applied (ADR 5a).
      if (value !== null && validSettingValue(definition, value)) return { value, source: scope };
    }
  }
  return { value: definition.defaultValue as SettingValue, source: 'default' as const };
}

/** The value in effect now, or at an earlier instant: rows only grow, so the history answers "what applied then". */
export function readSetting(db: Sqlite, key: SettingKey, at?: number): SettingValue {
  return effective(db, settingDefinition(key)!, at).value;
}
export const idleMinutes = (db: Sqlite) => readSetting(db, 'security.idle-minutes') as number;
export const rememberedDays = (db: Sqlite) => readSetting(db, 'security.remembered-days') as number;
/** A value the leadership has set, or null while the default applies (then the code policy alone decides). */
export function changedSetting(db: Sqlite, key: SettingKey): SettingValue | null {
  const { value, source } = effective(db, settingDefinition(key)!);
  return source === 'default' ? null : value;
}
/** F78: tiles unless the leadership chose the login form. */
export const tileSignIn = (db: Sqlite) => readSetting(db, 'access.sign-in') === 'tiles';
interface Person { id: string; name: string; manager?: boolean }
function activePeople(db: Sqlite): Person[] {
  return db.prepare<[], Person>('SELECT id,display_name name FROM employee_accounts WHERE active=1 ORDER BY display_name COLLATE NOCASE,id').all();
}
/** F74: active employees with the Management role flagged; deputies are chosen among the others. */
function peopleWithRoles(db: Sqlite): Person[] {
  return db.prepare<[], { id: string; name: string; manager: number }>(`SELECT a.id,a.display_name name,EXISTS(SELECT 1 FROM employee_roles r WHERE r.employee_id=a.id AND r.role='Management') manager
    FROM employee_accounts a WHERE a.active=1 ORDER BY a.display_name COLLATE NOCASE,a.id`).all().map(person => ({ ...person, manager: person.manager === 1 }));
}
/** The version a setting's value has reached (0 while never changed); stored with decisions taken under it. */
export function settingVersion(db: Sqlite, key: SettingKey): number {
  if (!hasSettings(db)) return 0;
  const definition = settingDefinition(key)!;
  return db.prepare<[string, string, string], { v: number | null }>('SELECT max(version) v FROM setting_values WHERE studio_id=? AND scope=? AND key=?').get(STUDIO_ID, writeScope(definition), key)?.v ?? 0;
}
/** F78: the profiles the sign-in screen shows, in the leadership's order; unlisted active employees follow by name. */
export function profileTiles(db: Sqlite): Person[] {
  const tiles = readSetting(db, 'access.profile-tiles') as ProfileTiles, people = activePeople(db);
  const position = new Map(tiles.order.map((id, index) => [id, index])), hidden = new Set(tiles.hidden);
  return people.filter(person => !hidden.has(person.id))
    .sort((a, b) => (position.get(a.id) ?? Infinity) - (position.get(b.id) ?? Infinity) || people.indexOf(a) - people.indexOf(b));
}
export function registerChannels(db: Sqlite): readonly RegisterChannel[] {
  return readSetting(db, 'register.channels') === 'private-and-organizations' ? ['B2C', 'B2B'] : ['B2C'];
}

function view(db: Sqlite, definition: SettingDefinition, editable: boolean): SettingView {
  const written = hasSettings(db) ? rows(db, writeScope(definition), definition.key) : [];
  const last = written.at(-1);
  const { value, source } = effective(db, definition);
  return {
    ...(definition.type === 'profile-tiles' ? { people: activePeople(db) } : definition.type === 'deputies' || definition.type === 'absences' ? { people: peopleWithRoles(db) } : {}),
    key: definition.key as SettingKey, value, source, version: last?.version ?? 0, changedAt: last?.changed_at ?? null, changedBy: last?.name ?? null, editable,
    history: written.map((row, index) => ({ version: row.version, value: parse(row.value_json), previous: index ? parse(written[index - 1]!.value_json) : null, changedAt: row.changed_at, changedBy: row.name })).reverse(),
  };
}
export function listSettings(db: Sqlite, may: (definition: SettingDefinition) => boolean): SettingView[] {
  return (studioSettings as readonly SettingDefinition[]).map(definition => view(db, definition, may(definition)));
}

export interface ChangeSettingCommand { key: string; value: unknown; expectedVersion: number; commandId: string }
/** One change is one new row; a repeated command after a lost answer returns the same result. */
export function changeSetting(db: Sqlite, actor: string, command: ChangeSettingCommand, now = Date.now()): SettingView {
  const definition = settingDefinition(command.key) ?? fail('INVALID_INPUT');
  if (!uuid.test(command.commandId) || !Number.isInteger(command.expectedVersion) || command.expectedVersion < 0) fail('INVALID_INPUT');
  if (!validSettingValue(definition, command.value)) fail('INVALID_INPUT');
  if (definition.type === 'profile-tiles' && command.value !== null) {
    // Only active employees can be ordered or hidden; a stale screen must reload instead of saving unknown ids.
    const active = new Set(activePeople(db).map(person => person.id)), tiles = command.value as ProfileTiles;
    if (![...tiles.order, ...tiles.hidden].every(id => active.has(id))) fail('INVALID_INPUT');
  }
  if ((definition.type === 'deputies' || definition.type === 'absences') && command.value !== null) {
    // A deputy is an active employee without the Management role; an absence is marked for a manager only.
    const people = new Map(peopleWithRoles(db).map(person => [person.id, person]));
    const deputies = definition.type === 'deputies' ? command.value as DeputiesSetting['defaultValue'] : [];
    const absences = definition.type === 'absences' ? command.value as AbsencesSetting['defaultValue'] : [];
    if (!deputies.every(deputy => people.get(deputy.employeeId)?.manager === false) || !absences.every(absence => people.get(absence.employeeId)?.manager === true)) fail('INVALID_INPUT');
  }
  const scope = writeScope(definition), value = command.value === null ? null : JSON.stringify(command.value);
  const replay = db.prepare<[string], { key: string; scope: string; value_json: string | null; actor_id: string; version: number }>('SELECT key,scope,value_json,actor_id,version FROM setting_values WHERE command_id=?').get(command.commandId);
  if (replay) {
    if (replay.key !== definition.key || replay.scope !== scope || replay.value_json !== value || replay.actor_id !== actor || replay.version !== command.expectedVersion + 1) fail('CONFLICT');
    return view(db, definition, true);
  }
  const current = rows(db, scope, definition.key).at(-1)?.version ?? 0;
  if (current !== command.expectedVersion) fail('CONFLICT');
  db.prepare('INSERT INTO setting_values(studio_id,scope,key,version,value_json,actor_id,changed_at,command_id) VALUES(?,?,?,?,?,?,?,?)')
    .run(STUDIO_ID, scope, definition.key, current + 1, value, actor, now, command.commandId);
  return view(db, definition, true);
}

interface PreferenceRow { version: number; theme: string; menu: string }
export function readPreferences(db: Sqlite, employeeId: string): EmployeePreferences {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='employee_preferences'").get()) return defaultPreferences;
  const row = db.prepare<[string, string], PreferenceRow>('SELECT version,theme,menu FROM employee_preferences WHERE studio_id=? AND employee_id=? ORDER BY version DESC LIMIT 1').get(STUDIO_ID, employeeId);
  return row ? { theme: row.theme as EmployeePreferences['theme'], menu: row.menu as EmployeePreferences['menu'], version: row.version } : defaultPreferences;
}
export interface ChangePreferencesCommand { theme: unknown; menu: unknown; expectedVersion: number; commandId: string }
/** Each employee changes only their own preferences. */
export function changePreferences(db: Sqlite, employeeId: string, command: ChangePreferencesCommand, now = Date.now()): EmployeePreferences {
  if (!uuid.test(command.commandId) || !Number.isInteger(command.expectedVersion) || command.expectedVersion < 0
    || !themePreferences.includes(command.theme as never) || !menuPreferences.includes(command.menu as never)) fail('INVALID_INPUT');
  const replay = db.prepare<[string], { employee_id: string; theme: string; menu: string; version: number }>('SELECT employee_id,theme,menu,version FROM employee_preferences WHERE command_id=?').get(command.commandId);
  if (replay) {
    if (replay.employee_id !== employeeId || replay.theme !== command.theme || replay.menu !== command.menu || replay.version !== command.expectedVersion + 1) fail('CONFLICT');
    return readPreferences(db, employeeId);
  }
  const current = readPreferences(db, employeeId).version;
  if (current !== command.expectedVersion) fail('CONFLICT');
  db.prepare('INSERT INTO employee_preferences(studio_id,employee_id,version,theme,menu,actor_id,changed_at,command_id) VALUES(?,?,?,?,?,?,?,?)')
    .run(STUDIO_ID, employeeId, current + 1, command.theme, command.menu, employeeId, now, command.commandId);
  return readPreferences(db, employeeId);
}
