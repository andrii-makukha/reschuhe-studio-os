"use client";

import { useEffect } from "react";
import type { ThemePreference } from "./settings-registry";

/**
 * F73: keeps <html data-theme> in step with the signed-in employee's choice. The first paint already carries the
 * theme (set on the server in layout.tsx), so this only matters after sign-in, sign-out or a change in "My view".
 * "system" follows macOS through the media query in theme.css, without script.
 */
export function useApplyTheme(theme: ThemePreference) {
  useEffect(() => {
    if (document.documentElement.dataset.theme !== theme) document.documentElement.dataset.theme = theme;
  }, [theme]);
}
