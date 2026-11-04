import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import { LocalizationProvider } from "@/localization/localization-provider";
import { getMessages } from "@/localization/messages";
import { ApplicationShell } from "@/components/application-shell";
import { WorkspaceProvider } from "@/workspaces/workspace-provider";
import { getSystemStatus } from "@/server/system/system-status";
import "./globals.css";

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

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="de">
      <body className={onest.variable}>
        <LocalizationProvider><WorkspaceProvider status={getSystemStatus()}><ApplicationShell>{children}</ApplicationShell></WorkspaceProvider></LocalizationProvider>
      </body>
    </html>
  );
}
