'use client';
import { useLayoutEffect } from 'react';

// Runs once the root layout is hydrated: stops holding clicks and releases the one held by earlyClickScript.
export function HydrationMark() {
  // A layout effect runs in the commit itself: from here on React handles clicks directly.
  useLayoutEffect(() => {
    document.documentElement.dataset.hydrated = 'true';
    (window as Window & { __rsHydrated?: () => void }).__rsHydrated?.();
  }, []);
  return null;
}
