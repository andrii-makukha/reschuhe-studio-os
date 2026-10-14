"use client";

import type { ReactNode } from "react";
import { useLocalization } from "@/localization/localization-provider";

export function ApplicationShell({ children }: { children: ReactNode }) {
  const { locale, messages, setLocale } = useLocalization();

  return (
    <div className="application-shell">
      <a className="skip-link" href="#main-content">{messages.skipToContent}</a>
      <header className="application-header">
        <div className="brand-lockup" aria-label={messages.applicationName}>
          <span className="brand-wordmark">{messages.wordmark}</span>
          <span className="brand-product">{messages.productName}</span>
        </div>
        <div className="language-selector" role="group" aria-label={messages.languageLabel}>
          <button type="button" lang="de" aria-pressed={locale === "de"} onClick={() => setLocale("de")}>
            {messages.germanLanguage}
          </button>
          <button type="button" lang="ru" aria-pressed={locale === "ru"} onClick={() => setLocale("ru")}>
            {messages.russianLanguage}
          </button>
        </div>
      </header>
      {children}
      <footer className="application-footer">
        <span>{messages.foundationNotice}</span>
        <span className="logo-pending">{messages.logoPending}</span>
      </footer>
    </div>
  );
}
