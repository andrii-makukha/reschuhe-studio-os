"use client";
import { useLocalization } from "@/localization/localization-provider";
export function LanguageSwitcher() {
  const { locale, messages, setLocale } = useLocalization();
  return <div className="language-selector" role="group" aria-label={messages.languageLabel}><button type="button" lang="de" aria-pressed={locale === "de"} onClick={() => setLocale("de")}>{messages.germanLanguage}</button><button type="button" lang="ru" aria-pressed={locale === "ru"} onClick={() => setLocale("ru")}>{messages.russianLanguage}</button></div>;
}
