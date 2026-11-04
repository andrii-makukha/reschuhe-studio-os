import { defaultLocale, isLocale, type Locale } from "./messages";

/** The only browser-persisted application value: a non-sensitive language preference. */
export const localePreferenceKey = "reschuhe-studio-os.locale";
const localeChangedEvent = "reschuhe-studio-os:locale-changed";
let sessionPreference: Locale | undefined;
let transientPreference = false;

export function getServerLocaleSnapshot(): Locale {
  return defaultLocale;
}

export function getStoredLocalePreference(): Locale {
  if (typeof window === "undefined") return defaultLocale;
  try {
    const stored = window.localStorage.getItem(localePreferenceKey);
    return isLocale(stored) ? stored : defaultLocale;
  } catch {
    return defaultLocale;
  }
}

export function getLocaleSnapshot(): Locale {
  return sessionPreference ?? getStoredLocalePreference();
}

export function setPreferredLocale(locale: Locale, options: { persist?: boolean } = {}): void {
  if (!isLocale(locale) || typeof window === "undefined") return;
  sessionPreference = locale;
  transientPreference = options.persist === false;
  try {
    if (options.persist !== false) window.localStorage.setItem(localePreferenceKey, locale);
  } catch {
    // Private browsing or denied storage must not prevent changing the interface language.
  }
  window.dispatchEvent(new Event(localeChangedEvent));
}

export function subscribeToLocale(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if ((event.key === localePreferenceKey || event.key === null) && !transientPreference) {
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
