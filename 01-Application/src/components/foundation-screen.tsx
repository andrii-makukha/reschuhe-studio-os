"use client";
import { useLocalization } from "@/localization/localization-provider";
import { useWorkspace } from "@/workspaces/workspace-provider";
import { Badge } from "./ui/controls";
export function TechnicalStatus() {
  const { messages } = useLocalization();
  const { status } = useWorkspace();
  const ready = status.application && status.storage && status.database;
  const checks = [{ label: messages.application, value: status.application }, { label: messages.database, value: status.database }, { label: messages.storage, value: status.storage }];
  return <section className="panel technical-status"><div className="section-heading"><h2>{messages.overviewSystem}</h2><Badge tone={ready ? "success" : "warning"}>{ready ? messages.ready : messages.attention}</Badge></div><p className="muted">{messages.overviewSystemDescription}</p><dl className="definition-list">{checks.map(check => <div key={check.label}><dt>{check.label}</dt><dd>{check.value ? messages.checkPassed : messages.checkUnavailable}</dd></div>)}</dl><p className="field-help">{messages.noAuthentication}</p></section>;
}
