"use client";
import { useLocalization } from "@/localization/localization-provider";
import { useStaffAccess } from "@/staff-access/access-provider";
import { accessErrorMessage } from "@/staff-access/access-errors";

export function LanguageSwitcher() {
  const { locale, messages } = useLocalization();
  const { session, changeLocale, localePending, error, notice } = useStaffAccess();
  return <div className="language-control"><div className="language-selector" role="group" aria-label={messages.languageLabel} aria-busy={localePending}><button type="button" lang="de" aria-pressed={locale === "de"} disabled={localePending} onClick={() => void changeLocale("de")}>{messages.germanLanguage}</button><button type="button" lang="ru" aria-pressed={locale === "ru"} disabled={localePending} onClick={() => void changeLocale("ru")}>{messages.russianLanguage}</button></div>{session && error && <span className="language-feedback field-error" role="alert">{accessErrorMessage(error, messages)}</span>}{notice === "localeSaved" && <span className="sr-only" role="status">{messages.accessLocaleSaved}</span>}</div>;
}
