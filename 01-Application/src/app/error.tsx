"use client";

import { ApplicationMessage } from "@/components/application-message";

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ApplicationMessage kind="error" onRetry={reset} />;
}
