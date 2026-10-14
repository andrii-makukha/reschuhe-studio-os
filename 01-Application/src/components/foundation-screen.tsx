"use client";

import { useLocalization } from "@/localization/localization-provider";
import { ApplicationShell } from "./application-shell";

type SystemStatus = {
  application: boolean;
  storage: boolean;
  database: boolean;
};

export function FoundationScreen({ status }: { status: SystemStatus }) {
  const { messages } = useLocalization();
  const ready = status.application && status.storage && status.database;
  const checks = [
    { key: "application", title: messages.application, detail: messages.applicationDetail, passed: status.application },
    { key: "database", title: messages.database, detail: messages.databaseDetail, passed: status.database },
    { key: "storage", title: messages.storage, detail: messages.storageDetail, passed: status.storage },
  ];

  return (
    <ApplicationShell>
      <main id="main-content" className="foundation-main" tabIndex={-1}>
        <section className="foundation-introduction" aria-labelledby="page-heading">
          <div className="environment-label"><span aria-hidden="true" />{messages.development}</div>
          <h1 id="page-heading">{messages.heading}</h1>
          <p className="introduction-copy">{messages.introduction}</p>
          <div className="stage-summary">
            <span className="stage-number">{messages.stage}</span>
            <div>
              <h2>{messages.stageName}</h2>
              <p>{messages.stageDescription}</p>
            </div>
          </div>
        </section>
        <section className="system-panel" aria-labelledby="system-heading">
          <div className="system-panel-heading">
            <div>
              <h2 id="system-heading">{messages.statusHeading}</h2>
              <p>{messages.statusDescription}</p>
            </div>
            <span className="development-badge">{messages.developmentLabel}</span>
          </div>
          <div className="system-summary" data-state={ready ? "ready" : "attention"}>
            <span className="system-symbol" aria-hidden="true">{ready ? "✓" : "!"}</span>
            <div>
              <h3>{ready ? messages.ready : messages.attention}</h3>
              <p>{ready ? messages.readyDescription : messages.attentionDescription}</p>
            </div>
          </div>
          <dl className="system-checks">
            {checks.map((check) => (
              <div className="system-check" key={check.key}>
                <dt><span>{check.title}</span><small>{check.detail}</small></dt>
                <dd data-state={check.passed ? "passed" : "unavailable"}>
                  <span className="check-dot" aria-hidden="true" />
                  {check.passed ? messages.checkPassed : messages.checkUnavailable}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      </main>
    </ApplicationShell>
  );
}
