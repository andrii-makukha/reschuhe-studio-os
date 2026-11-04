"use client";

import { useLayoutEffect, type RefObject } from "react";
import { playMotion, type MotionIntent } from "./animate";

export function useEnterMotion<T extends HTMLElement>(ref: RefObject<T | null>, intent: MotionIntent, enabled = true): void {
  useLayoutEffect(() => {
    if (!enabled || !ref.current) return;
    return playMotion(ref.current, intent);
  }, [ref, intent, enabled]);
}
