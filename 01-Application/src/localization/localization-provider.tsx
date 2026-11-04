"use client";

import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { getMessages, type Locale } from "./messages";
import { getLocaleSnapshot, getServerLocaleSnapshot, setPreferredLocale, subscribeToLocale } from "./locale-preference";

type Localization = {
  locale: Locale;
  messages: ReturnType<typeof getMessages>;
  setLocale: (locale: Locale, options?: { persist?: boolean }) => void;
};

const LocalizationContext = createContext<Localization | null>(null);

export function LocalizationProvider({ children }: { children: ReactNode }) {
  const locale = useSyncExternalStore(subscribeToLocale, getLocaleSnapshot, getServerLocaleSnapshot);
  const messages = useMemo(() => getMessages(locale), [locale]);
  const value = useMemo(() => ({ locale, messages, setLocale: setPreferredLocale }), [locale, messages]);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = messages.browserTitle;
  }, [locale, messages.browserTitle]);

  return <LocalizationContext.Provider value={value}>{children}</LocalizationContext.Provider>;
}

export function useLocalization(): Localization {
  const context = useContext(LocalizationContext);
  if (!context) throw new Error("LocalizationProvider is required.");
  return context;
}
