"use client";

import { useEffect, useState } from "react";
import { Button, Dialog } from "@/components/ui/controls";
import { Toast } from "@/components/ui/states";
import { useLocalization } from "@/localization/localization-provider";
import { useStaffAccess } from "./access-provider";

/**
 * F78 (owner 10.12.2026): 30 seconds before the automatic lock a dialog counts down; "Continue" keeps working.
 * ⌘⇧L switches the employee at once. Both keep the shift open and the unsaved input for the same employee.
 */
export function IdleLock() {
  const { messages } = useLocalization();
  const { idleWarningUntil, stayActive, lock, notice, clearNotice } = useStaffAccess();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (idleWarningUntil === null) return;
    const tick = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(tick);
  }, [idleWarningUntil]);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!event.isTrusted || !(event.metaKey || event.ctrlKey) || !event.shiftKey || event.altKey || event.key.toLowerCase() !== "l") return;
      event.preventDefault();
      void lock("switch");
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [lock]);
  const seconds = idleWarningUntil === null ? 0 : Math.max(0, Math.ceil((idleWarningUntil - now) / 1000));
  return <>
    <Dialog open={idleWarningUntil !== null} onClose={() => void stayActive()} title={messages.idleWarningTitle.replace("{s}", String(seconds))} closeLabel={messages.close} className="idle-warning">
      <p className="dialog-copy" data-testid="idle-warning">{messages.idleWarningText}</p>
      <div className="dialog-actions"><Button onClick={() => void stayActive()} autoFocus>{messages.idleContinue}</Button></div>
    </Dialog>
    {/* Only while there is news: pages keep a single toast region of their own. */}
    {notice === "draftsRestored" && <Toast message={messages.draftRestored} onDone={clearNotice} />}
  </>;
}
