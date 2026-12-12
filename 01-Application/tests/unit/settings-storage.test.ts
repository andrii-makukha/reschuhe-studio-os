import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { createAccessTestRoot } from '../support/access-test-root';
import { openAccessDatabase } from '../../src/server/database/access-database';
import { changePreferences, changeSetting, idleMinutes, listSettings, readPreferences, readSetting, registerChannels, rememberedDays } from '../../src/server/settings/settings-store';
import { settingsTables } from '../../src/server/settings/schema';
import { shiftControlTables } from '../../src/server/shifts/control-schema';
import { studioSettings, validSettingValue, writeScope, changePermission, settingDefinition } from '../../src/settings/settings-registry';

// F73 / schema 40 (owner approval 10.12.2026). Synthetic employees only, isolated test roots.
const roots: ReturnType<typeof createAccessTestRoot>[] = [];
afterEach(() => { for (const root of roots.splice(0)) root.cleanup(); });
function database() {
  const root = createAccessTestRoot(); roots.push(root);
  const connection = openAccessDatabase(root.settings);
  const employee = (id: string) => connection.sqlite.prepare("INSERT INTO employee_accounts(id,login,display_name,locale,active,version,auth_version,created_at,updated_at) VALUES(?,?,?,'de',1,1,1,1,1)").run(id, id, 'TEST ' + id);
  employee('lead'); employee('other');
  return { db: connection.sqlite, close: () => connection.close() };
}
const tablesOf = (db: Database.Database) => db.prepare<[], { name: string }>("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(row => row.name);
const insertSetting = (db: Database.Database, studio: string, key: string) => db.prepare("INSERT INTO setting_values(studio_id,scope,key,version,value_json,actor_id,changed_at,command_id) VALUES(?,'studio',?,1,'1','lead',1,?)").run(studio, key, randomUUID());

describe('schema 40', () => {
  it('rejects a studio id or a key with any character outside the allowed set, not only the first one', () => {
    const { db, close } = database();
    try {
      expect(() => insertSetting(db, 'main!x', 'security.idle-minutes')).toThrow(/CHECK constraint/);
      expect(() => insertSetting(db, 'main', 'security.idle minutes')).toThrow(/CHECK constraint/);
      expect(() => insertSetting(db, 'main', 'Security.idle')).toThrow(/CHECK constraint/);
      expect(() => db.prepare("INSERT INTO employee_preferences(studio_id,employee_id,version,theme,menu,actor_id,changed_at,command_id) VALUES('ma in','lead',1,'light','collapsed','lead',1,?)").run(randomUUID())).toThrow(/CHECK constraint/);
      insertSetting(db, 'main', 'security.idle-minutes');
      expect(db.prepare("SELECT studio_id FROM setting_values").get()).toEqual({ studio_id: 'main' });
    } finally { close(); }
  });

  it('keeps every row: a change is a new version, updates and deletes are refused', () => {
    const { db, close } = database();
    try {
      insertSetting(db, 'main', 'security.idle-minutes');
      expect(() => db.prepare("UPDATE setting_values SET value_json='2'").run()).toThrow(/IMMUTABLE/);
      expect(() => db.prepare('DELETE FROM setting_values').run()).toThrow(/IMMUTABLE/);
      changePreferences(db, 'lead', { theme: 'dark', menu: 'wide', expectedVersion: 0, commandId: randomUUID() });
      expect(() => db.prepare("UPDATE employee_preferences SET theme='light'").run()).toThrow(/IMMUTABLE/);
      expect(() => db.prepare('DELETE FROM employee_preferences').run()).toThrow(/IMMUTABLE/);
    } finally { close(); }
  });

  it('gives every table created from schema 40 and 41 on a studio_id TEXT NOT NULL DEFAULT main (ADR multi-studio)', () => {
    const old = createAccessTestRoot({ schemaVersion: 39 }); roots.push(old);
    const before = new Database(old.settings.databasePath, { readonly: true }), after = database();
    try {
      const added = tablesOf(after.db).filter(name => !tablesOf(before).includes(name));
      expect(added).toEqual([...settingsTables, ...shiftControlTables].sort());
      for (const table of added) {
        const column = after.db.prepare<[], { name: string; type: string; notnull: number; dflt_value: string | null }>(`PRAGMA table_info(${table})`).all().find(item => item.name === 'studio_id');
        expect(column, table).toMatchObject({ type: 'TEXT', notnull: 1, dflt_value: "'main'" });
      }
    } finally { before.close(); after.close(); }
  });
});

describe('studio settings', () => {
  it('reads the defaults until something is changed', () => {
    const { db, close } = database();
    try {
      expect([idleMinutes(db), rememberedDays(db), registerChannels(db)]).toEqual([5, 30, ['B2C']]);
      expect(listSettings(db, () => true).map(view => [view.key, view.source, view.version])).toEqual(studioSettings.map(setting => [setting.key, 'default', 0]));
    } finally { close(); }
  });

  it('writes a new version with author and time, replays a repeated command and reports a conflict', () => {
    const { db, close } = database();
    try {
      const commandId = randomUUID();
      const first = changeSetting(db, 'lead', { key: 'security.idle-minutes', value: 10, expectedVersion: 0, commandId }, 1000);
      expect(first).toMatchObject({ value: 10, source: 'studio', version: 1, changedAt: 1000, changedBy: 'TEST lead' });
      expect(changeSetting(db, 'lead', { key: 'security.idle-minutes', value: 10, expectedVersion: 0, commandId }, 2000)).toMatchObject({ version: 1, changedAt: 1000 });
      expect(() => changeSetting(db, 'other', { key: 'security.idle-minutes', value: 5, expectedVersion: 0, commandId: randomUUID() })).toThrow('CONFLICT');
      expect(() => changeSetting(db, 'lead', { key: 'security.idle-minutes', value: 9, expectedVersion: 0, commandId })).toThrow('CONFLICT');
      const second = changeSetting(db, 'other', { key: 'security.idle-minutes', value: 5, expectedVersion: 1, commandId: randomUUID() }, 3000);
      expect(second.history.map(entry => [entry.version, entry.previous, entry.value, entry.changedBy])).toEqual([[2, 10, 5, 'TEST other'], [1, null, 10, 'TEST lead']]);
      expect(idleMinutes(db)).toBe(5);
      const reset = changeSetting(db, 'lead', { key: 'security.idle-minutes', value: null, expectedVersion: 2, commandId: randomUUID() });
      expect(reset).toMatchObject({ value: 5, source: 'default', version: 3 });
      expect(db.prepare('SELECT count(*) n FROM setting_values').get()).toEqual({ n: 3 });
    } finally { close(); }
  });

  it('refuses values outside the limits, unknown keys and malformed commands', () => {
    const { db, close } = database();
    try {
      for (const value of [0, 16, 7.5, '10', true]) expect(() => changeSetting(db, 'lead', { key: 'security.idle-minutes', value, expectedVersion: 0, commandId: randomUUID() })).toThrow('INVALID_INPUT');
      expect(() => changeSetting(db, 'lead', { key: 'security.remembered-days', value: 31, expectedVersion: 0, commandId: randomUUID() })).toThrow('INVALID_INPUT');
      expect(() => changeSetting(db, 'lead', { key: 'register.channels', value: 'everyone', expectedVersion: 0, commandId: randomUUID() })).toThrow('INVALID_INPUT');
      expect(() => changeSetting(db, 'lead', { key: 'storage.free-days', value: 2, expectedVersion: 0, commandId: randomUUID() })).toThrow('INVALID_INPUT');
      expect(() => changeSetting(db, 'lead', { key: 'security.idle-minutes', value: 10, expectedVersion: 0, commandId: 'not-a-uuid' })).toThrow('INVALID_INPUT');
      expect(db.prepare('SELECT count(*) n FROM setting_values').get()).toEqual({ n: 0 });
    } finally { close(); }
  });

  it('writes network settings at the network level and studio settings at the studio level', () => {
    const { db, close } = database();
    try {
      changeSetting(db, 'lead', { key: 'register.channels', value: 'private-and-organizations', expectedVersion: 0, commandId: randomUUID() });
      changeSetting(db, 'lead', { key: 'security.remembered-days', value: 7, expectedVersion: 0, commandId: randomUUID() });
      expect(db.prepare('SELECT key,scope FROM setting_values ORDER BY key').all()).toEqual([{ key: 'register.channels', scope: 'network' }, { key: 'security.remembered-days', scope: 'network' }]);
      expect([registerChannels(db), rememberedDays(db), readSetting(db, 'register.channels')]).toEqual([['B2C', 'B2B'], 7, 'private-and-organizations']);
      // A network-only setting ignores a studio row, should one ever exist (ADR 5a).
      db.prepare("INSERT INTO setting_values(studio_id,scope,key,version,value_json,actor_id,changed_at,command_id) VALUES('main','studio','security.remembered-days',1,'2','lead',1,?)").run(randomUUID());
      expect(rememberedDays(db)).toBe(7);
      expect(listSettings(db, definition => definition.level !== 'network').map(view => [view.key, view.editable])).toEqual([['security.idle-minutes', true], ['security.remembered-days', false], ['register.channels', false], ['access.sign-in', true], ['access.profile-tiles', true]]);
    } finally { close(); }
  });
});

describe('registry', () => {
  it('needs settings:network for network settings and settings:studio for the others', () => {
    expect(studioSettings.map(setting => [setting.key, writeScope(setting), changePermission(setting)])).toEqual([
      ['security.idle-minutes', 'studio', 'settings:studio'], ['security.remembered-days', 'network', 'settings:network'], ['register.channels', 'network', 'settings:network'],
      ['access.sign-in', 'studio', 'settings:studio'], ['access.profile-tiles', 'studio', 'settings:studio']]);
    const idle = settingDefinition('security.idle-minutes')!;
    expect([validSettingValue(idle, null), validSettingValue(idle, 1), validSettingValue(idle, 15), validSettingValue(idle, 16)]).toEqual([true, true, true, false]);
    for (const setting of studioSettings) expect(setting.key).toMatch(/^[a-z][a-z0-9._-]{2,79}$/);
  });
});

describe('personal preferences', () => {
  it('starts light and collapsed, keeps each employee separate and refuses unknown values', () => {
    const { db, close } = database();
    try {
      expect(readPreferences(db, 'lead')).toEqual({ theme: 'light', menu: 'collapsed', version: 0 });
      expect(changePreferences(db, 'lead', { theme: 'system', menu: 'wide', expectedVersion: 0, commandId: randomUUID() })).toEqual({ theme: 'system', menu: 'wide', version: 1 });
      expect(readPreferences(db, 'other')).toEqual({ theme: 'light', menu: 'collapsed', version: 0 });
      expect(() => changePreferences(db, 'lead', { theme: 'dark', menu: 'wide', expectedVersion: 0, commandId: randomUUID() })).toThrow('CONFLICT');
      expect(() => changePreferences(db, 'lead', { theme: 'sepia', menu: 'wide', expectedVersion: 1, commandId: randomUUID() })).toThrow('INVALID_INPUT');
      expect(() => changePreferences(db, 'lead', { theme: 'dark', menu: 'half', expectedVersion: 1, commandId: randomUUID() })).toThrow('INVALID_INPUT');
    } finally { close(); }
  });
});
