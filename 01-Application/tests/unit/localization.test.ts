import { afterEach, describe, expect, it, vi } from "vitest";
import { german } from "../../src/localization/dictionaries/german";
import { russian } from "../../src/localization/dictionaries/russian";
import { formatCurrency, formatDate, formatNumber, formatPairQuantity } from "../../src/localization/formatting";
import { getMessages, normalizeLocale, resolveTranslation } from "../../src/localization/messages";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("local dictionaries", () => {
  it("defaults invalid preferences to German", () => {
    for (const value of [undefined, null, "en", "RU", {}, 42]) {
      expect(normalizeLocale(value)).toBe("de");
    }
    expect(normalizeLocale("ru")).toBe("ru");
  });

  it("has a Russian value for every German key", () => {
    expect(Object.keys(russian).sort()).toEqual(Object.keys(german).sort());
    expect(Object.values(russian).every((value) => value.trim().length > 0)).toBe(true);
  });

  it("switches Deutsch to Russian and back without changing the application identity", () => {
    expect(getMessages("de").heading).toBe("Interne Studioverwaltung");
    expect(getMessages("ru").heading).toBe("Внутренняя система управления студией");
    expect(getMessages("ru").applicationName).toBe(getMessages("de").applicationName);
    expect(getMessages("de").heading).toBe(german.heading);
  });

  it("falls back to German when a translation is missing at runtime", () => {
    expect(resolveTranslation("heading", {})).toBe(german.heading);
    expect(resolveTranslation("heading", { heading: undefined })).toBe(german.heading);
    expect(resolveTranslation("heading", { heading: russian.heading })).toBe(russian.heading);
  });
});

describe("studio formatting", () => {
  it("formats numbers and EUR using each interface language", () => {
    expect(formatNumber(1234.5, "de")).toBe("1.234,5");
    expect(formatNumber(1234.5, "ru").replace(/\s/g, " ")).toBe("1 234,5");
    expect(formatCurrency(1234.5, "de").replace(/\s/g, " ")).toBe("1.234,50 €");
    expect(formatCurrency(1234.5, "ru").replace(/\s/g, " ")).toBe("1 234,50 €");
  });

  it.each([
    [0, "0 Paare", "0 пар"],
    [1, "1 Paar", "1 пара"],
    [2, "2 Paare", "2 пары"],
    [5, "5 Paare", "5 пар"],
    [11, "11 Paare", "11 пар"],
    [21, "21 Paare", "21 пара"],
  ] as const)("formats the grammatical pair quantity %i in DE and RU", (quantity, de, ru) => {
    expect(formatPairQuantity(quantity, "de")).toBe(de);
    expect(formatPairQuantity(quantity, "ru")).toBe(ru);
  });

  it("uses Berlin time across midnight in winter and summer", () => {
    const options = { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false } as const;
    expect(formatDate(new Date("2025-12-31T23:30:00Z"), "de", options)).toBe("01.01.2026, 00:30");
    expect(formatDate(new Date("2026-07-01T22:30:00Z"), "de", options)).toBe("02.07.2026, 00:30");
  });
});

describe("language preference", () => {
  it("stores only the selected locale in browser preferences", async () => {
    const values = new Map<string, string>();
    const dispatchEvent = vi.fn();
    vi.stubGlobal("window", {
      localStorage: { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) },
      dispatchEvent,
    });
    const preference = await import("../../src/localization/locale-preference");
    expect(preference.getLocaleSnapshot()).toBe("de");
    preference.setPreferredLocale("ru");
    expect(values).toEqual(new Map([["reschuhe-studio-os.locale", "ru"]]));
    expect(preference.getLocaleSnapshot()).toBe("ru");
    vi.resetModules();
    const reopened = await import("../../src/localization/locale-preference");
    expect(reopened.getLocaleSnapshot()).toBe("ru");
  });

  it("keeps a confirmed employee language out of the pre-login locale cache", async () => {
    const values = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) },
      dispatchEvent: vi.fn(),
    });
    const preference = await import("../../src/localization/locale-preference");
    preference.setPreferredLocale("ru");
    preference.setPreferredLocale("de", { persist: false });
    expect(preference.getLocaleSnapshot()).toBe("de");
    expect(preference.getStoredLocalePreference()).toBe("ru");
    expect(values).toEqual(new Map([["reschuhe-studio-os.locale", "ru"]]));
    vi.resetModules();
    const reopened = await import("../../src/localization/locale-preference");
    expect(reopened.getLocaleSnapshot()).toBe("ru");
  });

  it("keeps language switching usable if browser storage is denied", async () => {
    vi.stubGlobal("window", {
      localStorage: { getItem: () => { throw new Error("Denied"); }, setItem: () => { throw new Error("Denied"); } },
      dispatchEvent: vi.fn(),
    });
    const preference = await import("../../src/localization/locale-preference");
    expect(preference.getLocaleSnapshot()).toBe("de");
    expect(() => preference.setPreferredLocale("ru")).not.toThrow();
    expect(preference.getLocaleSnapshot()).toBe("ru");
    preference.setPreferredLocale("de");
    expect(preference.getLocaleSnapshot()).toBe("de");
  });
});
