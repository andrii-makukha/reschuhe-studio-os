import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import { cookies } from "next/headers";
import type { AccessSession } from "@/staff-access/access-contract";
import { SESSION_COOKIE } from "@/server/staff-access-http/request-guards";
import { staffAccessRuntime } from "@/server/staff-access-http/access-runtime";
import { LocalizationProvider } from "@/localization/localization-provider";
import { getMessages } from "@/localization/messages";
import { ApplicationShell } from "@/components/application-shell";
import { AccessProvider, AccessWorkspaceBoundary } from "@/staff-access/access-provider";
import { getSystemStatus } from "@/server/system/system-status";
import { earlyClickScript } from "@/hydration/early-clicks";
import { HydrationMark } from "@/hydration/hydration-mark";
import "./globals.css";
import "@/atelier/atelier.css";

const onest = localFont({
  src: "../../public/fonts/Onest-Variable.ttf",
  variable: "--rs-os-font-onest",
  display: "swap",
  weight: "100 900",
});

export const dynamic = "force-dynamic";
const messages = getMessages("de");
export const metadata: Metadata = {
  title: messages.browserTitle,
  description: messages.introduction,
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default async function RootLayout({ children }: { children: ReactNode }) {
  let initialSession: AccessSession | null = null;
  try {
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    initialSession = token ? staffAccessRuntime().service.getSession(token) : null;
  } catch { /* Public setup/unavailable state is rechecked by AccessProvider; no fallback identity. */ }
  return (
    // F73: the employee's theme is on the first paint, so a dark or macOS theme never flashes light.
    <html lang="de" data-theme={initialSession?.preferences.theme ?? "light"}>
      <body className={onest.variable}>
        {/* T-003: hold a click made before hydration and replay it after. */}
        <script dangerouslySetInnerHTML={{ __html: earlyClickScript }} />
        <LocalizationProvider><AccessProvider initialSession={initialSession}><AccessWorkspaceBoundary status={getSystemStatus()}><ApplicationShell>{children}</ApplicationShell></AccessWorkspaceBoundary></AccessProvider></LocalizationProvider>
        <HydrationMark />
      </body>
    </html>
  );
}
