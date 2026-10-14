import { german, type Dictionary, type TranslationKey } from "./dictionaries/german";
import { russian } from "./dictionaries/russian";

export const supportedLocales = ["de", "ru"] as const;
export type Locale = (typeof supportedLocales)[number];
export const defaultLocale: Locale = "de";

export function isLocale(value: unknown): value is Locale {
  return value === "de" || value === "ru";
}

export function normalizeLocale(value: unknown): Locale {
  return isLocale(value) ? value : defaultLocale;
}

/** German remains the runtime fallback even if an imported dictionary is incomplete. */
export function resolveTranslation(key: TranslationKey, translation?: Partial<Dictionary>): string {
  return translation?.[key] ?? german[key];
}

const dictionaries: Record<Locale, Dictionary> = { de: german, ru: russian };

export function getMessages(locale: Locale): Dictionary {
  const translation = dictionaries[normalizeLocale(locale)];
  return Object.fromEntries(
    Object.keys(german).map((key) => [key, resolveTranslation(key as TranslationKey, translation)]),
  ) as Dictionary;
}
