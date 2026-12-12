"use client";

import { CustomerWorkspaceLink as Link } from "@/customer-workspace/customer-workspace-link";
import { usePricingWorkspace } from "@/service-pricing/pricing-workspace-provider";
import { pricingErrorMessage } from "@/service-pricing/pricing-errors";
import { recoverBusinessPrivacy } from "@/staff-access/access-events";
import { OrderWorkspaceChrome } from "@/order-workspace/order-workspace-chrome";
import { useOrderWorkspace } from "@/order-workspace/order-workspace-provider";
import { orderErrorMessage } from "@/order-workspace/order-errors";
import { CustomerWorkspaceChrome } from "@/customer-workspace/customer-workspace-chrome";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLocalization } from "@/localization/localization-provider";
import { findWorkspaceByPath } from "@/workspaces/workspace-model";
import { NavigationRail, useGoShortcuts, useQueueCount } from "./navigation/navigation-rail";
import { useWorkspace } from "@/workspaces/workspace-provider";
import { Badge, Button, Dialog, PageHeader } from "./ui/controls";import { ErrorState } from "./ui/states";
import { LanguageSwitcher } from "./language-switcher";
import { BrandIdentity } from "./brand-identity";
import { useStaffAccess } from "@/staff-access/access-provider";
import { useApplyTheme } from "@/settings/use-apply-theme";
import { accessRoleLabel } from "@/staff-access/access-labels";
import { AccessDeniedScreen } from "@/staff-access/access-screen";
import { MotionRegion } from "@/motion/motion-region";
import { IdleLock } from "@/staff-access/idle-warning";
import { ShiftControlBar } from "@/shifts/shift-control-bar";

export function ApplicationShell({ children }: { children: ReactNode }) {
  const { messages } = useLocalization();
  const { enabled, setEnabled } = useWorkspace();
  const { session, hasPermission, logout, lock, refresh } = useStaffAccess();
  const orderWorkspace = useOrderWorkspace();
  const pricingWorkspace = usePricingWorkspace();
  const canDemo = (["customers", "organizations", "orders", "processing"] as const).some(id => hasPermission(`workspace:${id}`));
  const pathname = usePathname();
  const previousPath = useRef(pathname);
  const [navigationOpen, setNavigationOpen] = useState(false);
  // F58: collapsed by default; "Menu" widens the rail until the page reloads (only the language may be stored in the browser).
  // F73: the rail opens as the employee chose in "My view"; the Menu button changes it until the next reload or preference change.
  const preferenceKey = session ? `${session.contextId}:${session.preferences.version}` : "signed-out";
  const [railToggle, setRailToggle] = useState<{ key: string; wide: boolean } | null>(null);
  const railWide = railToggle?.key === preferenceKey ? railToggle.wide : session?.preferences.menu === "wide";
  const setRailWide = (update: (wide: boolean) => boolean) => setRailToggle({ key: preferenceKey, wide: update(railWide) });
  useApplyTheme(session?.preferences.theme ?? "light");
  const queueCount = useQueueCount(pathname, enabled);
  useGoShortcuts();
  useEffect(() => {
    if (pathname !== previousPath.current) {
      previousPath.current = pathname;
      const frame = requestAnimationFrame(() => {
        // A fast user can already be typing when the next navigation frame arrives.
        const active = document.activeElement;
        if (active?.matches("input, textarea, select, [contenteditable=true]") && active.closest("#main-content")) return;
        document.getElementById("page-heading")?.focus({ preventScroll: true });
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [pathname]);
  const current = findWorkspaceByPath(pathname);
  return <div className="application-shell" data-testid="app-shell" data-rail={railWide ? "wide" : "narrow"}><IdleLock /><a className="skip-link" href="#main-content">{messages.skipToContent}</a>
    <aside className="sidebar"><Link prefetch={false} href="/operations" className="brand-lockup" aria-label={messages.applicationName}><BrandIdentity name={messages.wordmark} productName={messages.productName} compact={!railWide} /></Link><button type="button" className="rail-toggle" aria-expanded={railWide} aria-controls="rail-navigation" onClick={() => setRailWide(value => !value)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={railWide ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} /></svg>{railWide ? messages.navMenuCollapse : messages.navMenuExpand}</button><div id="rail-navigation" className="rail-scroll"><NavigationRail wide={railWide} queueCount={queueCount} /></div><div className="sidebar-footer"><span className="environment-dot" /><span className="sidebar-footer-text">{messages.localEnvironment}<small>{messages.developmentOnly}</small></span></div></aside>
    <div className="application-frame"><header className="topbar"><div className="topbar-location"><Link prefetch={false} href="/operations" className="compact-brand" aria-label={messages.applicationName}><BrandIdentity name={messages.wordmark} productName={messages.productName} compact /></Link><Button variant="ghost" className="navigation-toggle" aria-expanded={navigationOpen} aria-haspopup="dialog" onClick={() => setNavigationOpen(true)}>{messages.openNavigation}</Button><span className="workspace-label">{messages.workspaceLabel}</span><strong>{current ? messages[current.titleKey] : messages.productName}</strong></div><div className="topbar-actions"><span className="environment-tag">{messages.developmentLabel}</span><div className="access-current-employee" data-testid="current-employee"><span>{messages.accessCurrentEmployee}</span><strong>{session?.employee.displayName}</strong><small>{session?.employee.roles.map(role => accessRoleLabel(role, messages)).join(" · ")}</small></div><LanguageSwitcher />{canDemo && <Button variant={enabled ? "secondary" : "primary"} onClick={() => orderWorkspace.requestGlobalNavigation(() => setEnabled(!enabled))}>{enabled ? messages.demoDisable : messages.demoEnable}</Button>}<Button variant="secondary" onClick={() => void lock("switch")} aria-keyshortcuts="Meta+Shift+L" data-testid="switch-employee">{messages.switchEmployee}</Button><Button variant="ghost" onClick={() => void logout()}>{messages.accessSignOut}</Button></div></header>
      {!pricingWorkspace.fault && !orderWorkspace.fault && <><CustomerWorkspaceChrome /><OrderWorkspaceChrome /></>}
      {!enabled && <ShiftControlBar />}
      {enabled && <div className="demo-banner" data-testid="demo-banner" role="status"><Badge tone="warning">{messages.demoLabel}</Badge><p>{messages.demoNotice}<span>{messages.demoResetNotice}</span></p></div>}
      <main id="main-content" className="workspace-main" tabIndex={-1}><MotionRegion key={pathname}>{pricingWorkspace.fault ? <><PageHeader title={current?.id === "processing" ? messages.queueTitle : messages.pricingTitle}/><ErrorState title={current?.id === "processing" ? (pricingWorkspace.fault === "FORBIDDEN" ? messages.accessDeniedTitle : messages.queueError) : messages.errorHeading} description={current?.id === "processing" && pricingWorkspace.fault === "STORAGE_UNAVAILABLE" ? messages.queueTry : pricingErrorMessage(pricingWorkspace.fault,messages)} action={<Button variant="secondary" onClick={() => { recoverBusinessPrivacy(); void refresh(); }}>{messages.retry}</Button>}/></> : orderWorkspace.fault ? <><PageHeader title={messages.navOrders} /><ErrorState title={messages.errorHeading} description={orderErrorMessage(orderWorkspace.fault, messages)} action={<Button variant="secondary" onClick={() => { recoverBusinessPrivacy(); void refresh(); }}>{messages.retry}</Button>} /></> : current && !hasPermission(`workspace:${current.id}`) ? <AccessDeniedScreen /> : children}</MotionRegion></main>
      <footer className="application-footer"><span>{messages.foundationNotice}</span></footer>
    </div>
    <Dialog className="dialog-rail" open={navigationOpen} onClose={() => setNavigationOpen(false)} title={messages.navigationLabel} closeLabel={messages.closeNavigation}><NavigationRail wide queueCount={queueCount} onNavigate={() => setNavigationOpen(false)} /></Dialog>
  </div>;
}
