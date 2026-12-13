import type { AccessPermission } from "@/staff-access/access-contract";
import type { TranslationKey } from "@/localization/dictionaries/german";
import { MINUTES_PER_DAY, defaultWeekHours, holidayCodes, type ClosedDay, type HolidaySettings, type WeekHours } from "@/shifts/work-calendar";
import { defaultRateMap, defaultShelfCapacity, validRateMap, validShelfCapacity, type RateMap, type ShelfCapacity } from "@/intake/intake-rules";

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
  readonly unit: "minutes" | "hours" | "days";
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
/** F74: one reason for overtime. Built-in codes are translated; a reason the leadership adds carries its own text. */
export interface OvertimeReason { readonly code: string; readonly label: string | null }
export const builtInReasons = ["urgent", "pickup", "finish", "other"] as const;
export const deputyRights = ["overtime", "corrections", "weekly-review", "monthly-review", "sign-in-pause"] as const;
export type DeputyRight = (typeof deputyRights)[number];
export interface Deputy { readonly employeeId: string; readonly rights: readonly DeputyRight[] }
/** A manager away from the studio "from ... to ..." (dates inclusive): cases go straight to a deputy. */
export interface ManagerAbsence { readonly employeeId: string; readonly from: string; readonly to: string; readonly label: string }
export interface WeeklyTime { readonly day: number; readonly time: number }
interface Structured<Type extends string, Value> extends SettingBase { readonly type: Type; readonly defaultValue: Value }
export type WeekHoursSetting = Structured<"week-hours", WeekHours>;
export type HolidaysSetting = Structured<"holidays", HolidaySettings>;
export type ClosedDaysSetting = Structured<"closed-days", readonly ClosedDay[]>;
export type ReasonsSetting = Structured<"reasons", readonly OvertimeReason[]>;
export type WeeklyTimeSetting = Structured<"weekly-time", WeeklyTime>;
export type TimeSetting = Structured<"time", number>;
export type DeputiesSetting = Structured<"deputies", readonly Deputy[]>;
export type AbsencesSetting = Structured<"absences", readonly ManagerAbsence[]>;
/** F65: the rate proposed for each shoe type, and the pairs each shelf holds. */
export type RateMapSetting = Structured<"rate-map", RateMap>;
export type ShelfCapacitySetting = Structured<"shelf-capacity", ShelfCapacity>;
export type SettingDefinition = IntegerSetting | ChoiceSetting | ProfileTilesSetting | WeekHoursSetting | HolidaysSetting | ClosedDaysSetting
  | ReasonsSetting | WeeklyTimeSetting | TimeSetting | DeputiesSetting | AbsencesSetting | RateMapSetting | ShelfCapacitySetting;
export type SettingValue = number | string | ProfileTiles | WeekHours | HolidaySettings | readonly ClosedDay[] | readonly OvertimeReason[]
  | WeeklyTime | readonly Deputy[] | readonly ManagerAbsence[] | RateMap | ShelfCapacity;
export const MAX_CLOSED_DAYS = 100, MAX_ABSENCES = 50, MAX_REASONS = 20;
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
  // F74 (owner decisions 11.12.2026): working time, shift control, ArbZG, the leadership's reviews and the deputy.
  { key: "workday.hours", type: "week-hours", defaultValue: defaultWeekHours, level: "studio",
    labelKey: "settingHoursLabel", helpKey: "settingHoursHelp", effectKey: "settingHoursEffect" },
  { key: "workday.holidays", type: "holidays", defaultValue: { off: [], confirmed: [] }, level: "studio",
    labelKey: "settingHolidaysLabel", helpKey: "settingHolidaysHelp", effectKey: "settingHolidaysEffect" },
  { key: "workday.closed-days", type: "closed-days", defaultValue: [], level: "studio",
    labelKey: "settingClosedLabel", helpKey: "settingClosedHelp", effectKey: "settingClosedEffect" },
  // Owner decision 13.12.2026: the planned break of a working day, subtracted from the day's plan (timesheet, hours report).
  { key: "workday.planned-break-minutes", type: "integer", unit: "minutes", min: 0, max: 120, defaultValue: 60, level: "studio",
    labelKey: "settingPlannedBreakLabel", helpKey: "settingPlannedBreakHelp", effectKey: "settingPlannedBreakEffect" },
  { key: "shifts.start-reminder-minutes", type: "integer", unit: "minutes", min: 0, max: 120, defaultValue: 15, level: "studio",
    labelKey: "settingStartReminderLabel", helpKey: "settingStartReminderHelp", effectKey: "settingStartReminderEffect" },
  { key: "shifts.warning-minutes", type: "integer", unit: "minutes", min: 1, max: 60, defaultValue: 5, level: "studio",
    labelKey: "settingWarningLabel", helpKey: "settingWarningHelp", effectKey: "settingWarningEffect" },
  { key: "shifts.warning-sound", type: "choice", defaultValue: "on", level: "studio",
    options: [{ value: "on", labelKey: "settingSoundOn" }, { value: "off", labelKey: "settingSoundOff" }],
    labelKey: "settingSoundLabel", helpKey: "settingSoundHelp", effectKey: "settingSoundEffect" },
  { key: "shifts.off-hours-limit-hours", type: "integer", unit: "hours", min: 1, max: 12, defaultValue: 10, level: "studio",
    labelKey: "settingOffHoursLabel", helpKey: "settingOffHoursHelp", effectKey: "settingOffHoursEffect" },
  { key: "shifts.overtime-reasons", type: "reasons", defaultValue: builtInReasons.map(code => ({ code, label: null })), level: "studio",
    labelKey: "settingReasonsLabel", helpKey: "settingReasonsHelp", effectKey: "settingReasonsEffect" },
  { key: "arbzg.break-after-6h", type: "integer", unit: "minutes", min: 0, max: 120, defaultValue: 30, level: "studio",
    labelKey: "settingBreak6Label", helpKey: "settingBreak6Help", effectKey: "settingArbzgEffect" },
  { key: "arbzg.break-after-9h", type: "integer", unit: "minutes", min: 0, max: 180, defaultValue: 45, level: "studio",
    labelKey: "settingBreak9Label", helpKey: "settingBreak9Help", effectKey: "settingArbzgEffect" },
  { key: "arbzg.daily-warning-hours", type: "integer", unit: "hours", min: 1, max: 24, defaultValue: 10, level: "studio",
    labelKey: "settingDailyLabel", helpKey: "settingDailyHelp", effectKey: "settingArbzgEffect" },
  { key: "review.weekly-at", type: "weekly-time", defaultValue: { day: 1, time: 9 * 60 }, level: "studio",
    labelKey: "settingWeeklyLabel", helpKey: "settingWeeklyHelp", effectKey: "settingReviewEffect" },
  { key: "review.monthly-at", type: "time", defaultValue: 9 * 60, level: "studio",
    labelKey: "settingMonthlyLabel", helpKey: "settingMonthlyHelp", effectKey: "settingReviewEffect" },
  { key: "roles.deputies", type: "deputies", defaultValue: [], level: "studio",
    labelKey: "settingDeputiesLabel", helpKey: "settingDeputiesHelp", effectKey: "settingDeputiesEffect" },
  { key: "roles.manager-absences", type: "absences", defaultValue: [], level: "studio",
    labelKey: "settingAbsencesLabel", helpKey: "settingAbsencesHelp", effectKey: "settingAbsencesEffect" },
  { key: "roles.deputy-escalation-minutes", type: "integer", unit: "minutes", min: 5, max: 480, defaultValue: 30, level: "studio",
    labelKey: "settingEscalationLabel", helpKey: "settingEscalationHelp", effectKey: "settingEscalationEffect" },
  // F65 (owner decisions 13.12.2026): the intake proposes the due time, the rate and the shelf from these values.
  { key: "intake.service-days", type: "integer", unit: "days", min: 1, max: 14, defaultValue: 1, level: "studio",
    labelKey: "settingServiceDaysLabel", helpKey: "settingServiceDaysHelp", effectKey: "settingIntakeEffect" },
  { key: "intake.rate-by-type", type: "rate-map", defaultValue: defaultRateMap, level: "studio",
    labelKey: "settingRateMapLabel", helpKey: "settingRateMapHelp", effectKey: "settingIntakeEffect" },
  { key: "shelves.capacity", type: "shelf-capacity", defaultValue: defaultShelfCapacity, level: "studio",
    labelKey: "settingShelfCapacityLabel", helpKey: "settingShelfCapacityHelp", effectKey: "settingIntakeEffect" },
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
  if (definition.type === "choice") return typeof value === "string" && definition.options.some(option => option.value === value);
  if (definition.type === "week-hours") return validWeekHours(value);
  if (definition.type === "holidays") return validHolidays(value);
  if (definition.type === "closed-days") return validClosedDays(value);
  if (definition.type === "reasons") return validReasons(value);
  if (definition.type === "weekly-time") return isRecord(value, ["day", "time"]) && Number.isInteger(value.day) && Number(value.day) >= 1 && Number(value.day) <= 7 && validTime(value.time);
  if (definition.type === "time") return validTime(value);
  if (definition.type === "deputies") return validDeputies(value);
  if (definition.type === "rate-map") return validRateMap(value);
  if (definition.type === "shelf-capacity") return validShelfCapacity(value);
  return validAbsences(value);
}
const isRecord = <Keys extends string>(value: unknown, keys: readonly Keys[]): value is Record<Keys, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).sort().join() === [...keys].sort().join();
/** Minutes after midnight, on a five-minute step (F74 §2). */
const validTime = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value < MINUTES_PER_DAY && value % 5 === 0;
const validText = (value: unknown, max: number): value is string => typeof value === "string" && value.trim() === value && value.length >= 1 && value.length <= max;
const isoDay = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (value: unknown): value is string => typeof value === "string" && isoDay.test(value) && value >= "2020-01-01" && value <= "2199-12-31"
  && new Date(Date.parse(value + "T00:00:00Z")).toISOString().slice(0, 10) === value;
export function validWeekHours(value: unknown): value is WeekHours {
  return Array.isArray(value) && value.length === 7 && value.some(day => day !== null)
    && value.every(day => day === null || (isRecord(day, ["start", "end"]) && validTime(day.start) && validTime(day.end) && Number(day.end) > Number(day.start)));
}
function validHolidays(value: unknown): value is HolidaySettings {
  if (!isRecord(value, ["off", "confirmed"]) || !Array.isArray(value.off) || !Array.isArray(value.confirmed)) return false;
  return value.off.every(code => holidayCodes.includes(code)) && new Set(value.off).size === value.off.length && value.confirmed.length <= 200
    && value.confirmed.every(year => Number.isInteger(year) && year >= 2020 && year <= 2199) && new Set(value.confirmed).size === value.confirmed.length;
}
function validClosedDays(value: unknown): value is readonly ClosedDay[] {
  return Array.isArray(value) && value.length <= MAX_CLOSED_DAYS && new Set(value.map(day => day?.date)).size === value.length
    && value.every(day => isRecord(day, ["date", "label", "end"]) && validDate(day.date) && validText(day.label, 80) && (day.end === null || (validTime(day.end) && Number(day.end) > 0)));
}
function validReasons(value: unknown): value is readonly OvertimeReason[] {
  const code = /^[a-z0-9-]{1,40}$/;
  return Array.isArray(value) && value.length >= 1 && value.length <= MAX_REASONS && new Set(value.map(reason => reason?.code)).size === value.length
    && value.some(reason => reason?.code === "other")
    && value.every(reason => isRecord(reason, ["code", "label"]) && typeof reason.code === "string" && code.test(reason.code)
      && (reason.label === null ? builtInReasons.includes(reason.code as never) : validText(reason.label, 60)));
}
function validDeputies(value: unknown): value is readonly Deputy[] {
  return Array.isArray(value) && value.length <= MAX_PROFILE_TILES && new Set(value.map(deputy => deputy?.employeeId)).size === value.length
    && value.every(deputy => isRecord(deputy, ["employeeId", "rights"]) && typeof deputy.employeeId === "string" && uuid.test(deputy.employeeId)
      && Array.isArray(deputy.rights) && deputy.rights.length >= 1 && deputy.rights.every(right => deputyRights.includes(right)) && new Set(deputy.rights).size === deputy.rights.length);
}
function validAbsences(value: unknown): value is readonly ManagerAbsence[] {
  return Array.isArray(value) && value.length <= MAX_ABSENCES
    && value.every(item => isRecord(item, ["employeeId", "from", "to", "label"]) && typeof item.employeeId === "string" && uuid.test(item.employeeId)
      && validDate(item.from) && validDate(item.to) && String(item.to) >= String(item.from) && validText(item.label, 80));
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
  /** F78 profile tiles, F74 deputies and absences: the active employees the value can name (managers flagged). */
  readonly people?: readonly { readonly id: string; readonly name: string; readonly manager?: boolean }[];
  readonly history: readonly { readonly version: number; readonly value: SettingValue | null; readonly previous: SettingValue | null; readonly changedAt: number; readonly changedBy: string }[];
}
