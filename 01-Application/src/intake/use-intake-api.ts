"use client";

import { useCallback } from "react";
import { invalidateBusinessPrivacy, suspendBusinessTransport } from "@/staff-access/access-events";
import { useStaffAccess } from "@/staff-access/access-provider";

/** F65: one request helper for the intake screen; the error code of the server becomes the message of the thrown Error. */
export type IntakeRequest = (path: string, body: unknown, options?: { signal?: AbortSignal; file?: Blob; headers?: Record<string, string> }) => Promise<Response>;
export function useIntakeApi(): IntakeRequest {
  const { session, refresh } = useStaffAccess(), csrf = session?.csrfToken;
  return useCallback<IntakeRequest>(async (path, body, options = {}) => {
    if (!csrf) throw Error("CLOSED");
    const headers: Record<string, string> = { "X-CSRF-Token": csrf, ...options.headers, "Content-Type": options.file ? "application/octet-stream" : "application/json" };
    let response: Response;
    try {
      response = await fetch(path, { method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error", signal: options.signal, headers, body: options.file ?? JSON.stringify(body) });
    } catch (error) { if (!options.signal?.aborted) suspendBusinessTransport(); throw error; }
    if ([401, 403, 503].includes(response.status)) {
      invalidateBusinessPrivacy(response.status === 401 ? "UNAUTHENTICATED" : response.status === 403 ? "FORBIDDEN" : "STORAGE_UNAVAILABLE");
      void refresh(); throw Error("CLOSED");
    }
    if ([413, 415].includes(response.status)) throw Error("INVALID_PHOTO");
    if (!response.ok) { const failure = await response.json().catch(() => ({})) as { error?: unknown }; throw Error(typeof failure.error === "string" ? failure.error : "UNKNOWN"); }
    return response;
  }, [csrf, refresh]);
}
export async function json<T>(response: Promise<Response>): Promise<T> { return ((await (await response).json()) as { data: T }).data; }
