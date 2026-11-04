"use client";

import { useOptionalOrderWorkspace } from "@/order-workspace/order-workspace-provider";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import type { ComponentProps } from "react";
import { useOptionalCustomerWorkspace } from "./customer-workspace-provider";

export function CustomerWorkspaceLink({ href, onNavigate, ...props }: Omit<ComponentProps<typeof NextLink>, "href"> & { href: string }) {
  const workspace = useOptionalCustomerWorkspace();
  const router = useRouter();
  const orders = useOptionalOrderWorkspace();
  return <NextLink {...props} href={href} prefetch={false} onNavigate={event => {
    let prevented = false;
    onNavigate?.({ ...event, preventDefault: () => { prevented = true; event.preventDefault(); } });
    if (prevented || (!workspace?.hasDirtyDrafts && !orders?.hasDirtyDrafts)) return;
    event.preventDefault();
    const navigate = () => { if (props.replace) router.replace(href, { scroll: props.scroll }); else router.push(href, { scroll: props.scroll }); };
    if (orders?.hasDirtyDrafts) orders.requestGlobalNavigation(navigate); else if (workspace) workspace.requestNavigation(navigate); else navigate();
  }} />;
}
