import { defaultLocale, isLocale, type Locale } from "./messages";

/** The only browser-persisted application value: a non-sensitive language preference. */
export const localePreferenceKey = "reschuhe-studio-os.locale";
const localeChangedEvent = "reschuhe-studio-os:locale-changed";
let sessionPreference: Locale | undefined;

export function getServerLocaleSnapshot(): Locale {
  return defaultLocale;
}

export function getLocaleSnapshot(): Locale {
  if (sessionPreference) return sessionPreference;
  if (typeof window === "undefined") return defaultLocale;
  try {
    const stored = window.localStorage.getItem(localePreferenceKey);
    return isLocale(stored) ? stored : defaultLocale;
  } catch {
    return defaultLocale;
  }
}

export function setPreferredLocale(locale: Locale): void {
  if (!isLocale(locale) || typeof window === "undefined") return;
  sessionPreference = locale;
  try {
    window.localStorage.setItem(localePreferenceKey, locale);
  } catch {
    // Private browsing or denied storage must not prevent changing the interface language.
  }
  window.dispatchEvent(new Event(localeChangedEvent));
}

export function subscribeToLocale(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === localePreferenceKey || event.key === null) {
      sessionPreference = undefined;
      onChange();
    }
  };
  window.addEventListener(localeChangedEvent, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(localeChangedEvent, onChange);
    window.removeEventListener("storage", onStorage);
  };
}
