"use client";

import Link from "next/link";
import { useLocalization } from "@/localization/localization-provider";
import { ApplicationShell } from "./application-shell";

type ApplicationMessageProps = { kind: "not-found" } | { kind: "error"; onRetry: () => void };

export function ApplicationMessage(props: ApplicationMessageProps) {
  const { messages } = useLocalization();
  const notFound = props.kind === "not-found";

  return (
    <ApplicationShell>
      <main id="main-content" className="message-main" tabIndex={-1}>
        <div className="environment-label"><span aria-hidden="true" />{messages.development}</div>
        <h1>{notFound ? messages.notFoundHeading : messages.errorHeading}</h1>
        <p>{notFound ? messages.notFoundDescription : messages.errorDescription}</p>
        {props.kind === "error" ? (
          <button className="primary-button" type="button" onClick={props.onRetry}>{messages.retry}</button>
        ) : (
          <Link className="primary-button" href="/">{messages.returnHome}</Link>
        )}
      </main>
    </ApplicationShell>
  );
}
