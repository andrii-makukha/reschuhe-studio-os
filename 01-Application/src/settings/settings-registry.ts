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
export type SettingDefinition = IntegerSetting | ChoiceSetting;
export type SettingValue = number | string;

export const studioSettings = [
  // Owner decision 10.12.2026: 15 minutes until the profile tiles of F78; only shortening below the code ceiling.
  { key: "security.idle-minutes", type: "integer", unit: "minutes", min: 1, max: 15, defaultValue: 15, level: "studio",
    labelKey: "settingIdleLabel", helpKey: "settingIdleHelp", effectKey: "settingIdleEffect" },
  // F42: remembered sign-in with Touch ID; a shorter period also shortens remembered sign-ins already given.
  { key: "security.remembered-days", type: "integer", unit: "days", min: 1, max: 30, defaultValue: 30, level: "network",
    labelKey: "settingRememberedLabel", helpKey: "settingRememberedHelp", effectKey: "settingRememberedEffect" },
  // F62: the accountant's register covers the studio's private customers; organisations can be included later.
  { key: "register.channels", type: "choice", defaultValue: "private", level: "network",
    options: [{ value: "private", labelKey: "settingRegisterPrivate" }, { value: "private-and-organizations", labelKey: "settingRegisterAll" }],
    labelKey: "settingRegisterLabel", helpKey: "settingRegisterHelp", effectKey: "settingRegisterEffect" },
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
  return typeof value === "string" && definition.options.some(option => option.value === value);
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
  readonly history: readonly { readonly version: number; readonly value: SettingValue | null; readonly previous: SettingValue | null; readonly changedAt: number; readonly changedBy: string }[];
}
