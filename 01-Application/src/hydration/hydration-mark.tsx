'use client';
import { useEffect } from 'react';

// Runs once the root layout is hydrated: releases the click held by earlyClickScript.
export function HydrationMark() {
  useEffect(() => {
    document.documentElement.dataset.hydrated = 'true';
    (window as Window & { __rsHydrated?: () => void }).__rsHydrated?.();
  }, []);
  return null;
}
