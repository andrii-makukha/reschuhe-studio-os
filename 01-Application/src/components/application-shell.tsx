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
import { workspaceDefinitions, findWorkspaceByPath } from "@/workspaces/workspace-model";
import { useWorkspace } from "@/workspaces/workspace-provider";
import { Badge, Button, Dialog, PageHeader, StatePanel } from "./ui/controls";
import { LanguageSwitcher } from "./language-switcher";
import { BrandIdentity } from "./brand-identity";
import { useStaffAccess } from "@/staff-access/access-provider";
import { accessRoleLabel } from "@/staff-access/access-labels";
import { AccessDeniedScreen } from "@/staff-access/access-screen";
import { MotionRegion } from "@/motion/motion-region";

// Fetch protected pages only on explicit navigation; speculative requests can outlive the current document.
function Navigation({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const { messages } = useLocalization();
  const { hasPermission } = useStaffAccess();
  const current = findWorkspaceByPath(pathname);
  const groups = ["groupOperations", "groupCustomers", "groupResources", "groupAnalysis", "groupAdministration"] as const;
  return <nav aria-label={messages.navigationLabel}>{groups.map(group => {
    const items = workspaceDefinitions.filter(item => item.groupKey === group && hasPermission(`workspace:${item.id}`));
    return items.length ? <div className="nav-group" key={group}><p>{messages[group]}</p><ul>{items.map(item => <li key={item.id}><Link prefetch={false} href={item.path} aria-current={current?.id === item.id ? "page" : undefined} onClick={onNavigate}><span>{messages[item.titleKey]}</span>{item.availability === "planned" && <span className="nav-planned">{messages.planned}</span>}</Link></li>)}</ul></div> : null;
  })}</nav>;
}

export function ApplicationShell({ children }: { children: ReactNode }) {
  const { messages } = useLocalization();
  const { enabled, setEnabled } = useWorkspace();
  const { session, hasPermission, logout, refresh } = useStaffAccess();
  const orderWorkspace = useOrderWorkspace();
  const pricingWorkspace = usePricingWorkspace();
  const canDemo = (["customers", "organizations", "orders", "processing"] as const).some(id => hasPermission(`workspace:${id}`));
  const pathname = usePathname();
  const previousPath = useRef(pathname);
  const [navigationOpen, setNavigationOpen] = useState(false);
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
  return <div className="application-shell" data-testid="app-shell"><a className="skip-link" href="#main-content">{messages.skipToContent}</a>
    <aside className="sidebar"><Link prefetch={false} href="/operations" className="brand-lockup" aria-label={messages.applicationName}><BrandIdentity name={messages.wordmark} productName={messages.productName} /></Link><Navigation /><div className="sidebar-footer"><span className="environment-dot" />{messages.localEnvironment}<small>{messages.developmentOnly}</small></div></aside>
    <div className="application-frame"><header className="topbar"><div className="topbar-location"><Link prefetch={false} href="/operations" className="compact-brand" aria-label={messages.applicationName}><BrandIdentity name={messages.wordmark} productName={messages.productName} compact /></Link><Button variant="ghost" className="navigation-toggle" aria-expanded={navigationOpen} aria-haspopup="dialog" onClick={() => setNavigationOpen(true)}>{messages.openNavigation}</Button><span className="workspace-label">{messages.workspaceLabel}</span><strong>{current ? messages[current.titleKey] : messages.productName}</strong></div><div className="topbar-actions"><span className="environment-tag">{messages.developmentLabel}</span><div className="access-current-employee" data-testid="current-employee"><span>{messages.accessCurrentEmployee}</span><strong>{session?.employee.displayName}</strong><small>{session?.employee.roles.map(role => accessRoleLabel(role, messages)).join(" · ")}</small></div><LanguageSwitcher />{canDemo && <Button variant={enabled ? "secondary" : "primary"} onClick={() => orderWorkspace.requestGlobalNavigation(() => setEnabled(!enabled))}>{enabled ? messages.demoDisable : messages.demoEnable}</Button>}<Button variant="ghost" onClick={() => void logout()}>{messages.accessSignOut}</Button></div></header>
      {!pricingWorkspace.fault && !orderWorkspace.fault && <><CustomerWorkspaceChrome /><OrderWorkspaceChrome /></>}
      {enabled && <div className="demo-banner" data-testid="demo-banner" role="status"><Badge tone="warning">{messages.demoLabel}</Badge><p>{messages.demoNotice}<span>{messages.demoResetNotice}</span></p></div>}
      <main id="main-content" className="workspace-main" tabIndex={-1}><MotionRegion key={pathname}>{pricingWorkspace.fault ? <><PageHeader title={current?.id === "processing" ? messages.queueTitle : messages.pricingTitle}/><StatePanel kind="error" title={current?.id === "processing" ? (pricingWorkspace.fault === "FORBIDDEN" ? messages.accessDeniedTitle : messages.queueError) : messages.errorHeading} description={current?.id === "processing" && pricingWorkspace.fault === "STORAGE_UNAVAILABLE" ? messages.queueTry : pricingErrorMessage(pricingWorkspace.fault,messages)} action={<Button variant="secondary" onClick={() => { recoverBusinessPrivacy(); void refresh(); }}>{messages.retry}</Button>}/></> : orderWorkspace.fault ? <><PageHeader title={messages.navOrders} /><StatePanel kind="error" title={messages.errorHeading} description={orderErrorMessage(orderWorkspace.fault, messages)} action={<Button variant="secondary" onClick={() => { recoverBusinessPrivacy(); void refresh(); }}>{messages.retry}</Button>} /></> : current && !hasPermission(`workspace:${current.id}`) ? <AccessDeniedScreen /> : children}</MotionRegion></main>
      <footer className="application-footer"><span>{messages.foundationNotice}</span><span>{messages.stage}</span></footer>
    </div>
    <Dialog open={navigationOpen} onClose={() => setNavigationOpen(false)} title={messages.navigationLabel} closeLabel={messages.closeNavigation}><Navigation onNavigate={() => setNavigationOpen(false)} /></Dialog>
  </div>;
}
