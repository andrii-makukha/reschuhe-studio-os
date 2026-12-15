"use client";
import { useLayoutEffect, useRef, type RefObject } from "react";
import { prefersReducedMotion } from "./motion-policy";

/** S11 / F65.3: timing from the theme's motion tokens; null when there must be no motion (Reduce motion, hidden page, no WAAPI). */
export type MotionSpeed = "fast" | "normal" | "slow";
export type MotionCurve = "standard" | "enter" | "exit";
export function motionTiming(element: Element | null, speed: MotionSpeed, curve: MotionCurve = "standard"): KeyframeAnimationOptions | null {
  if (!element?.isConnected || typeof (element as HTMLElement).animate !== "function" || prefersReducedMotion() || document.visibilityState !== "visible") return null;
  const style = getComputedStyle(element);
  const raw = style.getPropertyValue(`--rs-os-motion-${speed}`).trim();
  const amount = Number.parseFloat(raw), duration = raw.endsWith("ms") ? amount : raw.endsWith("s") ? amount * 1000 : 0;
  if (!(duration > 0)) return null;
  return { duration: Math.min(duration, 300), easing: style.getPropertyValue(`--rs-os-motion-ease-${curve}`).trim() || "ease-out", fill: "none" };
}

/** The block's height follows its content smoothly when `key` changes (a filter, a page), instead of jumping. */
export function useHeightTransition(ref: RefObject<HTMLElement | null>, key: string) {
  const last = useRef<{ key: string; height: number } | null>(null), running = useRef<Animation | null>(null);
  useLayoutEffect(() => {
    const element = ref.current; if (!element) return;
    if (last.current?.key === key) return;
    // Measure where the block really is now (a running change is stopped first), then the new height.
    const before = running.current ? element.getBoundingClientRect().height : last.current?.height;
    running.current?.cancel(); running.current = null;
    const height = element.getBoundingClientRect().height;
    const first = !last.current; last.current = { key, height };
    if (first || before === undefined || Math.abs(before - height) < 1) return;
    const timing = motionTiming(element, "normal", "standard"); if (!timing) return;
    const animation = element.animate([{ height: before + "px", overflow: "clip" }, { height: height + "px", overflow: "clip" }], timing);
    running.current = animation; animation.onfinish = () => { if (running.current === animation) running.current = null; };
  });
  useLayoutEffect(() => () => running.current?.cancel(), []);
  // Keep the measured height current between key changes (pictures may load, notices appear).
  useLayoutEffect(() => {
    const element = ref.current; if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => { if (last.current && !element.getAnimations().length) last.current = { ...last.current, height: element.getBoundingClientRect().height }; });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
}
