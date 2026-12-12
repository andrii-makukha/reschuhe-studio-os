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

/** Grammatical count for individually counted pieces; never combine it with pairs. */
export function formatPieceQuantity(value: number, locale: Locale): string {
  const selectedLocale = normalizeLocale(locale);
  const messages = getMessages(selectedLocale);
  const category = new Intl.PluralRules(internationalLocales[selectedLocale]).select(value);
  const unit = category === "one" ? messages.pieceOne : category === "few" ? messages.pieceFew : category === "many" ? messages.pieceMany : messages.pieceOther;
  return `${formatNumber(value, locale)} ${unit}`;
}

/** F73: a duration with its unit in words, e.g. "15 Minuten" / "15 минут", "30 Tage" / "30 дней". */
export function formatDuration(value: number, unit: "minute" | "hour" | "day", locale: Locale): string {
  return new Intl.NumberFormat(internationalLocales[normalizeLocale(locale)], { style: "unit", unit, unitDisplay: "long" }).format(value);
}
