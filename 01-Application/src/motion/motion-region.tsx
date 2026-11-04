"use client";

import { useRef, type ReactNode } from "react";
import { useEnterMotion } from "./use-enter-motion";

/** Owns only entrance motion. The session/workspace providers own all data lifetime. */
export function MotionRegion({ children, className = "", intent = "workspace" }: { children: ReactNode; className?: string; intent?: "panel" | "workspace" }) {
  const ref = useRef<HTMLDivElement>(null);
  useEnterMotion(ref, intent);
  return <div ref={ref} className={`motion-region ${className}`} data-motion={intent}>{children}</div>;
}
/** Mount only after a confirmed server commit; never infer success from animation. */
export function CommitFeedback({ children }: { children: ReactNode }) {
  const line = useRef<HTMLSpanElement>(null);
  useEnterMotion(line, "confirmation");
  return <div className="commit-feedback" role="status"><span ref={line} aria-hidden="true" className="commit-feedback-line" /><p>{children}</p></div>;
}
