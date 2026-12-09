"use client";

import { useEffect, type RefObject } from "react";
import { navigationFocusEvent, type NavigationAnchor } from "./navigation-model";

/**
 * F58: menu items that lead to a field of an existing page (Intake → customer search, Pickup → tag field).
 * The field takes the focus when the page opens with its anchor, and again when the item is chosen on the open page.
 */
export function useNavigationFocus(anchor: NavigationAnchor, field: RefObject<HTMLElement | null>, active: boolean) {
  useEffect(() => {
    if (!active) return;
    const focus = () => requestAnimationFrame(() => {
      const target = field.current instanceof HTMLInputElement ? field.current : field.current?.querySelector("input");
      if (!target) return;
      target.scrollIntoView({ block: "center" });
      target.focus({ preventScroll: true });
    });
    const onEvent = (event: Event) => { if ((event as CustomEvent<NavigationAnchor>).detail === anchor) focus(); };
    if (window.location.hash === "#" + anchor) focus();
    window.addEventListener(navigationFocusEvent, onEvent);
    return () => window.removeEventListener(navigationFocusEvent, onEvent);
  }, [anchor, field, active]);
}
