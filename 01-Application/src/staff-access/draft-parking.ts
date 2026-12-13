"use client";

import { useEffect, useRef } from "react";

/**
 * F78 (owner 10.12.2026): unsaved form input survives the automatic lock and "switch employee". Each form registers
 * how to collect its draft; before the lock the provider sends the drafts to the server, which keeps them in memory
 * for this employee only. After the same employee signs in again, the provider puts them here and each form takes
 * its own once while mounting. Nothing is written to browser storage.
 */
export type DraftSourceId = "customers" | "orders" | "pickup" | "intake";
type Collect = () => unknown;

const sources = new Map<DraftSourceId, Collect>();
let restored: Partial<Record<DraftSourceId, unknown>> = {};

/** Registers the current collector of a form; the latest render wins, unmounting removes it. */
export function useDraftSource(id: DraftSourceId, collect: Collect) {
  const latest = useRef(collect);
  useEffect(() => { latest.current = collect; });
  useEffect(() => {
    const read: Collect = () => latest.current();
    sources.set(id, read);
    return () => { if (sources.get(id) === read) sources.delete(id); };
  }, [id]);
}

/** Every registered form with something unsaved; a collector returns null when there is nothing to keep. */
export function collectDrafts(): Partial<Record<DraftSourceId, unknown>> {
  const drafts: Partial<Record<DraftSourceId, unknown>> = {};
  for (const [id, collect] of sources) {
    try { const value = collect(); if (value !== null && value !== undefined) drafts[id] = JSON.parse(JSON.stringify(value)); } catch { /* a broken form never blocks the lock */ }
  }
  return drafts;
}

export function setRestoredDrafts(drafts: Readonly<Record<string, unknown>> | null) {
  restored = {};
  if (drafts) for (const id of ["customers", "orders", "pickup", "intake"] as const) if (id in drafts) restored[id] = drafts[id];
}
/** Read while mounting (React may render twice); the form confirms with useConsumedDraft once it is mounted. */
export function peekRestoredDraft(id: DraftSourceId): unknown { return restored[id]; }
/** After mounting, the draft is the form's own; the next mount starts empty. */
export function useConsumedDraft(id: DraftSourceId) { useEffect(() => { delete restored[id]; }, [id]); }
export function hasRestoredDrafts() { return Object.keys(restored).length > 0; }
