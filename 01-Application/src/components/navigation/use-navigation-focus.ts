"use client";

import { useLayoutEffect, type RefObject } from "react";
import { navigationFocusEvent, type NavigationAnchor } from "./navigation-model";

/**
 * F58: menu items that lead to a field of an existing page (Intake → customer search, Pickup → tag field).
 * The field takes the focus when the page opens with its anchor, and again when the item is chosen on the open page.
 * T-004: the focus moves at once, in the commit that shows the field, so a tag scanner's first characters are not lost;
 * only a field that is not there yet is tried again on the next frame.
 */
export function useNavigationFocus(anchor: NavigationAnchor, field: RefObject<HTMLElement | null>, active: boolean) {
  useLayoutEffect(() => {
    if (!active) return;
    const place = () => {
      const target = field.current instanceof HTMLInputElement ? field.current : field.current?.querySelector("input");
      if (!target) return false;
      target.scrollIntoView({ block: "center" });
      target.focus({ preventScroll: true });
      return true;
    };
    const focus = () => { if (!place()) requestAnimationFrame(place); };
    const onEvent = (event: Event) => { if ((event as CustomEvent<NavigationAnchor>).detail === anchor) focus(); };
    if (window.location.hash === "#" + anchor) focus();
    window.addEventListener(navigationFocusEvent, onEvent);
    return () => window.removeEventListener(navigationFocusEvent, onEvent);
  }, [anchor, field, active]);
}
