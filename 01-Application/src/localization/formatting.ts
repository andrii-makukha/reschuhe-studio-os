import { getMessages, normalizeLocale, type Locale } from "./messages";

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

/** Grammatical unit for a count of pairs in the existing DE/RU dictionary system. */
export function formatPairUnit(value: number, locale: Locale): string {
  const selectedLocale = normalizeLocale(locale);
  const messages = getMessages(selectedLocale);
  const category = new Intl.PluralRules(internationalLocales[selectedLocale]).select(value);
  switch (category) {
    case "one": return messages.pairOne;
    case "few": return messages.pairFew;
    case "many": return messages.pairMany;
    default: return messages.pairOther;
  }
}

export function formatPairQuantity(value: number, locale: Locale): string {
  return `${formatNumber(value, locale)} ${formatPairUnit(value, locale)}`;
}
