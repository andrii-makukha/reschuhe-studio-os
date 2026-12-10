import type { AccessPermission } from "@/staff-access/access-contract";
import type { TranslationKey } from "@/localization/dictionaries/german";

/**
 * F73: the registry of studio settings. Code keeps the defaults and the limits; the database keeps changed values
 * (schema 40, setting_values). A setting enters the registry only when something reads it, so the screen never shows
 * a value without effect. Levels follow ADR-multi-studio: network (owner), studio, network-default (studio may override).
 */
export type SettingLevel = "network" | "studio" | "network-default";
export type SettingScope = "network" | "studio";

interface SettingBase {
  readonly key: string;
  readonly level: SettingLevel;
  readonly labelKey: TranslationKey;
  readonly helpKey: TranslationKey;
  /** Where the value takes effect; shown under the field. */
  readonly effectKey: TranslationKey;
}
export interface IntegerSetting extends SettingBase {
  readonly type: "integer";
  readonly unit: "minutes" | "days";
  readonly min: number;
  readonly max: number;
  readonly defaultValue: number;
}
export interface ChoiceSetting extends SettingBase {
  readonly type: "choice";
  readonly options: readonly { readonly value: string; readonly labelKey: TranslationKey }[];
  readonly defaultValue: string;
}
/** F78: which profiles the sign-in screen shows and in which order (UUIDs of employees). */
export interface ProfileTiles { readonly order: readonly string[]; readonly hidden: readonly string[] }
export interface ProfileTilesSetting extends SettingBase {
  readonly type: "profile-tiles";
  readonly defaultValue: ProfileTiles;
}
export type SettingDefinition = IntegerSetting | ChoiceSetting | ProfileTilesSetting;
export type SettingValue = number | string | ProfileTiles;
export const MAX_PROFILE_TILES = 50;

export const studioSettings = [
  // Owner decisions 10.12.2026: 5 minutes together with the profile tiles of F78; only shortening below the code ceiling.
  { key: "security.idle-minutes", type: "integer", unit: "minutes", min: 1, max: 15, defaultValue: 5, level: "studio",
    labelKey: "settingIdleLabel", helpKey: "settingIdleHelp", effectKey: "settingIdleEffect" },
  // F42: remembered sign-in with Touch ID; a shorter period also shortens remembered sign-ins already given.
  { key: "security.remembered-days", type: "integer", unit: "days", min: 1, max: 30, defaultValue: 30, level: "network",
    labelKey: "settingRememberedLabel", helpKey: "settingRememberedHelp", effectKey: "settingRememberedEffect" },
  // F62: the accountant's register covers the studio's private customers; organisations can be included later.
  { key: "register.channels", type: "choice", defaultValue: "private", level: "network",
    options: [{ value: "private", labelKey: "settingRegisterPrivate" }, { value: "private-and-organizations", labelKey: "settingRegisterAll" }],
    labelKey: "settingRegisterLabel", helpKey: "settingRegisterHelp", effectKey: "settingRegisterEffect" },
  // F78 (owner decision 08.12.2026): the sign-in screen shows profile tiles by default; the login form stays behind a link.
  { key: "access.sign-in", type: "choice", defaultValue: "tiles", level: "studio",
    options: [{ value: "tiles", labelKey: "settingSignInTiles" }, { value: "login", labelKey: "settingSignInLogin" }],
    labelKey: "settingSignInLabel", helpKey: "settingSignInHelp", effectKey: "settingSignInEffect" },
  // F78: the order and the hidden tiles; active employees missing from the order follow alphabetically.
  { key: "access.profile-tiles", type: "profile-tiles", defaultValue: { order: [], hidden: [] }, level: "studio",
    labelKey: "settingTilesLabel", helpKey: "settingTilesHelp", effectKey: "settingTilesEffect" },
] as const satisfies readonly SettingDefinition[];

export type SettingKey = (typeof studioSettings)[number]["key"];
export const settingKeys = studioSettings.map(setting => setting.key) as readonly SettingKey[];

export function settingDefinition(key: string): SettingDefinition | undefined {
  return (studioSettings as readonly SettingDefinition[]).find(setting => setting.key === key);
}

/** The scope a change is written to: network-only settings are network rows, the others studio rows. */
export function writeScope(definition: SettingDefinition): SettingScope {
  return definition.level === "network" ? "network" : "studio";
}

/** The permission needed to change a setting of this level (owner decision 10.12.2026: Management only). */
export function changePermission(definition: SettingDefinition): AccessPermission {
  return definition.level === "network" ? "settings:network" : "settings:studio";
}

/** Server-side validation of a proposed value; null means "back to the default". */
export function validSettingValue(definition: SettingDefinition, value: unknown): value is SettingValue | null {
  if (value === null) return true;
  if (definition.type === "integer") return typeof value === "number" && Number.isInteger(value) && value >= definition.min && value <= definition.max;
  if (definition.type === "profile-tiles") return validProfileTiles(value);
  return typeof value === "string" && definition.options.some(option => option.value === value);
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Shape only; that every id is an active employee is checked against the database when saving. */
export function validProfileTiles(value: unknown): value is ProfileTiles {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const tiles = value as Record<string, unknown>;
  if (Object.keys(tiles).sort().join() !== "hidden,order") return false;
  const list = (items: unknown): items is string[] => Array.isArray(items) && items.length <= MAX_PROFILE_TILES && items.every(item => typeof item === "string" && uuid.test(item)) && new Set(items).size === items.length;
  return list(tiles.order) && list(tiles.hidden);
}

/** Personal preferences (schema 40, employee_preferences). The language stays in employee_accounts.locale. */
export const themePreferences = ["light", "dark", "system"] as const;
export const menuPreferences = ["collapsed", "wide"] as const;
export type ThemePreference = (typeof themePreferences)[number];
export type MenuPreference = (typeof menuPreferences)[number];
export interface EmployeePreferences { readonly theme: ThemePreference; readonly menu: MenuPreference; readonly version: number }
export const defaultPreferences: EmployeePreferences = { theme: "light", menu: "collapsed", version: 0 };

/** One setting as the screen sees it: the value in effect, where it comes from and its history. */
export interface SettingView {
  readonly key: SettingKey;
  readonly value: SettingValue;
  readonly source: "default" | "network" | "studio";
  /** Version of the row the next change must follow (0 when never changed at this scope). */
  readonly version: number;
  readonly changedAt: number | null;
  readonly changedBy: string | null;
  readonly editable: boolean;
  /** F78, profile tiles only: the active employees the order can contain. */
  readonly people?: readonly { readonly id: string; readonly name: string }[];
  readonly history: readonly { readonly version: number; readonly value: SettingValue | null; readonly previous: SettingValue | null; readonly changedAt: number; readonly changedBy: string }[];
}
