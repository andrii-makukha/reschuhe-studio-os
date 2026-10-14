import { normalizeLocale, type Locale } from "./messages";

export const studioTimeZone = "Europe/Berlin";
export const studioCurrency = "EUR";
const internationalLocales: Record<Locale, string> = { de: "de-DE", ru: "ru-RU" };

export function formatDate(
  value: Date | number,
  locale: Locale,
  options: Omit<Intl.DateTimeFormatOptions, "timeZone"> = { dateStyle: "medium" },
): string {
  return new Intl.DateTimeFormat(internationalLocales[normalizeLocale(locale)], {
    ...options,
    timeZone: studioTimeZone,
  }).format(value);
}

export function formatCurrency(value: number, locale: Locale): string {
  return new Intl.NumberFormat(internationalLocales[normalizeLocale(locale)], {
    style: "currency",
    currency: studioCurrency,
  }).format(value);
}

export function formatNumber(value: number, locale: Locale): string {
  return new Intl.NumberFormat(internationalLocales[normalizeLocale(locale)]).format(value);
}
