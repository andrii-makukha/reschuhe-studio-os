"use client";
import Link from "next/link";
import { useLocalization } from "@/localization/localization-provider";
import { PageHeader, Button } from "./ui/controls";
type ApplicationMessageProps = { kind: "not-found" } | { kind: "error"; onRetry: () => void };
export function ApplicationMessage(props: ApplicationMessageProps) {
  const { messages } = useLocalization();
  const missing = props.kind === "not-found";
  return <><PageHeader title={missing ? messages.notFoundHeading : messages.errorHeading} description={missing ? messages.notFoundDescription : messages.errorDescription} /><div className="panel">{props.kind === "error" ? <Button onClick={props.onRetry}>{messages.retry}</Button> : <Link className="button button-primary" href="/operations">{messages.returnHome}</Link>}</div></>;
}
