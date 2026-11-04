"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLocalization } from "@/localization/localization-provider";
import { workspaceDefinitions, findWorkspaceByPath } from "@/workspaces/workspace-model";
import { useWorkspace } from "@/workspaces/workspace-provider";
import { Badge, Button, Dialog } from "./ui/controls";
import { LanguageSwitcher } from "./language-switcher";

function Navigation({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const { messages } = useLocalization();
  const current = findWorkspaceByPath(pathname);
  const groups = ["groupOperations", "groupCustomers", "groupAdministration"] as const;
  return <nav aria-label={messages.navigationLabel}>{groups.map(group => <div className="nav-group" key={group}><p>{messages[group]}</p><ul>{workspaceDefinitions.filter(item => item.groupKey === group).map(item => <li key={item.id}><Link href={item.path} aria-current={current?.id === item.id ? "page" : undefined} onClick={onNavigate}><span>{messages[item.titleKey]}</span>{item.availability === "planned" && <span className="nav-planned">{messages.planned}</span>}</Link></li>)}</ul></div>)}</nav>;
}

export function ApplicationShell({ children }: { children: ReactNode }) {
  const { messages } = useLocalization();
  const { enabled, setEnabled } = useWorkspace();
  const pathname = usePathname();
  const previousPath = useRef(pathname);
  const [navigationOpen, setNavigationOpen] = useState(false);
  useEffect(() => {
    if (pathname !== previousPath.current) {
      previousPath.current = pathname;
      const frame = requestAnimationFrame(() => document.getElementById("page-heading")?.focus({ preventScroll: true }));
      return () => cancelAnimationFrame(frame);
    }
  }, [pathname]);
  const current = findWorkspaceByPath(pathname);
  return <div className="application-shell" data-testid="app-shell"><a className="skip-link" href="#main-content">{messages.skipToContent}</a>
    <aside className="sidebar"><Link href="/operations" className="brand-lockup" aria-label={messages.applicationName}><span className="brand-wordmark">{messages.wordmark}</span><span className="brand-product">{messages.productName}</span></Link><Navigation /><div className="sidebar-footer"><span className="environment-dot" />{messages.localEnvironment}<small>{messages.developmentOnly}</small></div></aside>
    <div className="application-frame"><header className="topbar"><div className="topbar-location"><Button variant="ghost" className="navigation-toggle" aria-expanded={navigationOpen} aria-haspopup="dialog" onClick={() => setNavigationOpen(true)}>{messages.openNavigation}</Button><span className="workspace-label">{messages.workspaceLabel}</span><strong>{current ? messages[current.titleKey] : messages.productName}</strong></div><div className="topbar-actions"><span className="environment-tag">{messages.developmentLabel}</span><LanguageSwitcher /><Button variant={enabled ? "secondary" : "primary"} onClick={() => setEnabled(!enabled)}>{enabled ? messages.demoDisable : messages.demoEnable}</Button></div></header>
      {enabled && <div className="demo-banner" data-testid="demo-banner" role="status"><Badge tone="warning">{messages.demoLabel}</Badge><p>{messages.demoNotice}<span>{messages.demoResetNotice}</span></p></div>}
      <main id="main-content" className="workspace-main" tabIndex={-1}>{children}</main>
      <footer className="application-footer"><span>{messages.foundationNotice}</span><span>{messages.stage}</span></footer>
    </div>
    <Dialog open={navigationOpen} onClose={() => setNavigationOpen(false)} title={messages.navigationLabel} closeLabel={messages.closeNavigation}><Navigation onNavigate={() => setNavigationOpen(false)} /></Dialog>
  </div>;
}
