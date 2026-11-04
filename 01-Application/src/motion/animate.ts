"use client";

import { prefersReducedMotion, reducedMotionQuery } from "./motion-policy";

export type MotionIntent = "panel" | "workspace" | "confirmation";
const active = new WeakMap<HTMLElement, () => void>();
const settings = {
  panel: { duration: "--rs-os-dialog-motion-duration", distance: "--rs-os-dialog-motion-distance" },
  workspace: { duration: "--rs-os-workspace-motion-duration", distance: "--rs-os-workspace-motion-distance" },
  confirmation: { duration: "--rs-os-confirmation-motion-duration", distance: null },
} as const;

function milliseconds(value: string): number {
  const amount = Number.parseFloat(value);
  if (!Number.isFinite(amount) || amount < 0) return 0;
  return value.trim().endsWith("ms") ? amount : value.trim().endsWith("s") ? amount * 1000 : 0;
}
export function cancelMotion(element: HTMLElement): void { active.get(element)?.(); }

/** Visual only: never retains exiting DOM, delays close, changes focus or commits state. */
export function playMotion(element: HTMLElement, intent: MotionIntent): () => void {
  cancelMotion(element);
  if (!element.isConnected || typeof element.animate !== "function" || prefersReducedMotion() || document.visibilityState !== "visible") return () => {};
  // Confirmation scales a decorative guide line, never its accompanying text.
  if (intent === "confirmation" && element.getAttribute("aria-hidden") !== "true") return () => {};
  const style = getComputedStyle(element);
  const preset = settings[intent];
  const duration = milliseconds(style.getPropertyValue(preset.duration));
  if (!duration) return () => {};
  const distance = preset.distance ? style.getPropertyValue(preset.distance).trim() : "0px";
  const frames = intent === "confirmation"
    ? [{ transform: "scaleY(0)" }, { transform: "scaleY(1)" }]
    : [{ transform: `translateY(${distance})` }, { transform: "translateY(0px)" }];
  let animation: Animation;
  try {
    animation = element.animate(frames, { duration, easing: style.getPropertyValue("--rs-os-motion-enter-easing").trim() || "ease-out", fill: "none" });
  } catch { return () => {}; }
  const preference = window.matchMedia(reducedMotionQuery);
  let disposed = false;
  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    preference.removeEventListener("change", changedPreference);
    document.removeEventListener("visibilitychange", hidden);
    window.removeEventListener("pagehide", cancel);
    if (active.get(element) === cancel) active.delete(element);
  };
  const cancel = () => { if (disposed) return; cleanup(); animation.cancel(); };
  const changedPreference = () => { if (preference.matches) cancel(); };
  const hidden = () => { if (document.visibilityState !== "visible") cancel(); };
  active.set(element, cancel);
  preference.addEventListener("change", changedPreference);
  document.addEventListener("visibilitychange", hidden);
  window.addEventListener("pagehide", cancel, { once: true });
  // Completion only releases resources. Application state never waits for it.
  void animation.finished.then(cleanup, cleanup);
  return cancel;
}
