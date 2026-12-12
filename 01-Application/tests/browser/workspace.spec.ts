import { signIn } from '../support/access-browser';
import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import {archiveText} from '../../src/invoice-archive/text';
import { dayText } from '../../src/day-summary/text';
import { german } from "../../src/localization/dictionaries/german";
import { russian } from "../../src/localization/dictionaries/russian";
import { workspaceDefinitions } from "../../src/workspaces/workspace-model";

async function openDemo(page: Page, route = "/customers") {
  await page.goto(route);
  await page.getByRole("button", { name: german.demoEnable, exact: true }).click();
  await expect(page.getByTestId("demo-banner")).toBeVisible();
}

function entry(page: Page, href: string) {
  return page.locator(`a[href="${href}"], a[href^="${href}?"]`).first();
}

function storageFingerprint(directory: string): unknown[] {
  return readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name)).flatMap(item => {
    const filename = path.join(directory, item.name);
    const details = lstatSync(filename);
    if (details.isSymbolicLink()) throw new Error("Unexpected symlink in studio data");
    if (item.isDirectory()) return [{ filename, kind: "directory", mtime: details.mtimeMs }, ...storageFingerprint(filename)];
    return [{ filename, kind: "file", mtime: details.mtimeMs, hash: createHash("sha256").update(readFileSync(filename)).digest("hex") }];
  });
}

function customerFingerprint(dataRoot: string): string {
  const db = new Database(path.join(dataRoot, 'Database', 'reschuhe-studio.sqlite'), { readonly: true, fileMustExist: true });
  try {
    db.pragma('query_only = ON');
    const tables = ['customer_accounts','private_customers','organizations','organization_contacts','organization_units','customer_sequences','customer_commands','customer_events','orders','assets','order_items','work_lots','active_asset_visits','order_number_counters','order_commands','order_events','service_catalog','service_catalog_revisions','tax_configuration_versions','service_price_versions','commercial_drafts','commercial_lines','commercial_acceptances','pricing_commands','pricing_events'];
    return createHash('sha256').update(JSON.stringify(tables.map(table => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()))).digest('hex');
  } finally { db.close(); }
}

test.beforeEach(async ({ page }) => { await signIn(page,'owner'); });

test("every workspace has a direct route, a single shell and correct current navigation", async ({ page }) => {
  for (const workspace of workspaceDefinitions) {
    const response = await page.goto(workspace.path);
    expect(response?.status()).toBe(200);
    await expect(page.getByTestId("app-shell")).toHaveCount(1);
    await expect(page.getByRole("main")).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 1, name: workspace.id === "overview" ? dayText.de.title : workspace.id === "invoices" ? archiveText.de.title : workspace.id === "processing" ? german.queueTitle : workspace.id === "reports" ? german.wkTitle : german[workspace.titleKey], exact: true })).toBeVisible();
    // F58: the planned "documents" placeholder keeps its route but has no menu item.
    if (workspace.id === "documents") await expect(page.getByRole("navigation", { name: german.navigationLabel, exact: true }).locator('a[aria-current="page"]')).toHaveCount(0);
    else await expect(page.getByRole("navigation", { name: german.navigationLabel, exact: true }).locator('a[aria-current="page"]')).toHaveAttribute("href", workspace.path);
  }
  await page.goto("/orders");
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: german.navOrders, exact: true })).toBeVisible();
  const missing = await page.goto("/workspace-that-does-not-exist");
  expect(missing?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1, name: german.notFoundHeading, exact: true })).toBeVisible();
  await expect(page.getByTestId("app-shell")).toHaveCount(1);
  await expect(page.getByRole("main")).toHaveCount(1);
});

test("DEMO is opt-in, preserves list context, and resets on reload without business persistence", async ({ page }) => {
  const dataRoot = process.env.RS_DATA_ROOT || path.resolve("../02-Studio-Data");
  const businessDirectories = ["Customers", "Documents", "Photos", "Exports"].filter(name => { try { return lstatSync(path.join(dataRoot,name)).isDirectory(); } catch { return false; } });
  const before = businessDirectories.flatMap(name => storageFingerprint(path.join(dataRoot,name)));
  const customerBefore = customerFingerprint(dataRoot);
  const reads = new Set(["search", "get", "duplicates", "history", "contacts", "contact", "units", "unit"]);
  const writes: string[] = [];
  page.on("request", request => {
    const pathname = new URL(request.url()).pathname;
    const customerRead = request.method() === 'POST' && pathname.startsWith('/api/customer-workspace/') && reads.has(pathname.split('/').at(-1)!);
    const orderRead = request.method() === 'POST' && pathname.startsWith('/api/order-workspace/') && new Set(['search-orders','get-order','review-order','search-assets','get-asset','asset-history']).has(pathname.split('/').at(-1)!);
    const pricingRead = request.method() === 'POST' && pathname.startsWith('/api/service-pricing/') && new Set(['search-services','get-service','service-history','price-history','list-tax-configurations','tax-history','get-pricing','review-pricing']).has(pathname.split('/').at(-1)!);
    const daySummaryRead = request.method() === 'POST' && pathname === '/api/day-summary' && request.postData() === JSON.stringify({ action: 'view' });
    // F58: the workshop badge reads the queue (read-only) outside DEMO; DEMO switches the badge off.
    const queueRead = request.method() === 'POST' && pathname === '/api/processing/queue';
    // F74: the shift strip and the leadership rows read "control" and "attention" outside DEMO; DEMO unmounts both.
    const shiftRead = request.method() === 'POST' && pathname === '/api/shifts/clock' && ['control', 'attention'].includes(JSON.parse(request.postData() ?? '{}').action);
    if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method()) && !pathname.startsWith('/api/staff-access/') && !customerRead && !orderRead && !pricingRead && !daySummaryRead && !queueRead && !shiftRead) writes.push(`${request.method()} ${request.url()}`);
  });
  await page.goto("/customers");
  await expect(entry(page, "/customers/demo-customer-001")).toHaveCount(0);
  await page.getByRole("button", { name: german.demoEnable, exact: true }).click();
  const search = page.getByTestId("customer-search");
  await search.fill("DEMO-K-001");
  await expect(entry(page, "/customers/demo-customer-001")).toBeVisible();
  await expect(entry(page, "/customers/demo-customer-002")).toHaveCount(0);
  await entry(page, "/customers/demo-customer-001").click();
  await expect(page).toHaveURL(/\/customers\/demo-customer-001$/);
  await expect(entry(page, "/orders/demo-order-001")).toBeVisible();
  await expect(entry(page, "/orders/demo-order-002")).toBeVisible();
  await entry(page, "/orders/demo-order-002").click();
  await expect(page).toHaveURL(/\/orders\/demo-order-002$/);
  await page.goBack();
  await page.goBack();
  await expect(search).toHaveValue("DEMO-K-001");
  await page.getByRole("button", { name: german.russianLanguage, exact: true }).click();
  await expect(search).toHaveValue("DEMO-K-001");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");
  await expect(entry(page, "/customers/demo-customer-001")).toHaveCount(0);
  expect(await page.evaluate(() => Object.keys(localStorage).every(key => key === "reschuhe-studio-os.locale"))).toBe(true);
  expect(writes).toEqual([]);
  expect(customerFingerprint(dataRoot)).toBe(customerBefore);
  expect(businessDirectories.flatMap(name => storageFingerprint(path.join(dataRoot,name)))).toEqual(before);
});

test("customer type filter uses the same organization record and confirmed asset history keeps visits separate", async ({ page }) => {
  await openDemo(page);
  await page.getByTestId("customer-type-filter").selectOption("b2b");
  await expect(entry(page, "/organizations/demo-organization-001")).toBeVisible();
  await expect(entry(page, "/customers/demo-customer-001")).toHaveCount(0);
  await page.getByTestId("customer-type-filter").selectOption("b2c");
  await entry(page, "/customers/demo-customer-001").click();
  await entry(page, "/orders/demo-order-002").click();
  await page.getByRole("button", { name: /^DEMO-AS-001/ }).first().click();
  const history = page.getByRole("dialog", { name: german.assetHistory, exact: true });
  await expect(history).toBeVisible();
  await expect(history.locator('a[href="/orders/demo-order-001"]')).toBeVisible();
  await expect(history.locator('a[href="/orders/demo-order-002"]')).toBeVisible();
  await expect(history.getByRole("link")).toHaveCount(2);
  await history.press("Escape");
  await expect(history).not.toBeVisible();
});

test("drafts remain separate per customer, processing keeps the chosen order, and organization returns to its source list", async ({ page }) => {
  await openDemo(page);
  for (const [customerId, notes] of [["demo-customer-001", "Draft A"], ["demo-customer-002", "Draft B"]] as const) {
    await entry(page, `/customers/${customerId}`).click();
    await page.getByRole("button", { name: german.newOrder, exact: true }).click();
    const draft = page.getByRole("dialog", { name: german.draftTitle, exact: true });
    await draft.getByLabel(german.draftNotes, { exact: true }).fill(notes);
    await draft.getByRole("button", { name: german.close, exact: true }).click();
    await expect(draft).not.toBeVisible();
    await page.getByRole("link", { name: german.backToList }).click();
    await expect(page).toHaveURL(/\/customers$/);
  }
  await entry(page, "/customers/demo-customer-001").click();
  await page.getByRole("button", { name: german.newOrder, exact: true }).click();
  const restored = page.getByRole("dialog", { name: german.draftTitle, exact: true });
  await expect(restored.getByLabel(german.draftNotes, { exact: true })).toHaveValue("Draft A");
  await restored.getByRole("button", { name: german.close, exact: true }).click();
  await expect(restored).not.toBeVisible();
  await entry(page, "/orders/demo-order-002").click();
  await page.getByRole("link", { name: german.viewProcessing }).click();
  await expect(page).toHaveURL(/\/processing$/);
  await expect(page.getByRole("heading", { level: 2, name: "DEMO-RS-002", exact: true })).toBeVisible();
  await expect(page.getByLabel(german.order, { exact: true })).toHaveValue("demo-order-002");
  await expect(page.getByTestId("accepted-count")).toHaveText("2");
  await expect(page.getByRole("heading", { level: 2, name: "DEMO-RS-003", exact: true })).not.toBeVisible();
  await entry(page, "/customers").click();
  await page.getByTestId("customer-search").fill("DEMO-ORG");
  await page.getByTestId("customer-type-filter").selectOption("b2b");
  await entry(page, "/organizations/demo-organization-001").click();
  await page.getByRole("link", { name: german.backToList }).click();
  await expect(page).toHaveURL(/\/customers$/);
  await expect(page.getByTestId("customer-search")).toHaveValue("DEMO-ORG");
  await expect(page.getByTestId("customer-type-filter")).toHaveValue("b2b");
  await expect(entry(page, "/organizations/demo-organization-001")).toBeVisible();
});

test("draft keeps exact unfinished values across DE/RU, validates locally and returns focus", async ({ page }) => {
  await openDemo(page);
  await entry(page, "/customers/demo-customer-001").click();
  await page.getByRole("button", { name: german.newOrder, exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByLabel(german.draftNotes, { exact: true }).fill("Unfertiger Entwurf · незавершённый ввод");
  await dialog.getByTestId("draft-quantity").fill("3");
  await dialog.getByRole("button", { name: german.russianLanguage, exact: true }).click();
  await expect(dialog.getByLabel(russian.draftNotes, { exact: true })).toHaveValue("Unfertiger Entwurf · незавершённый ввод");
  await expect(dialog.getByTestId("draft-quantity")).toHaveValue("3");
  await expect(dialog.getByTestId("unsaved-draft")).toBeVisible();
  await expect(dialog.getByRole("button", { name: russian.unavailableAction, exact: true })).toBeDisabled();
  await expect(dialog.getByText(russian.draftNoSave, { exact: true })).toBeVisible();
  await dialog.getByTestId("draft-quantity").fill("0");
  await dialog.getByRole("button", { name: russian.checkDraft, exact: true }).click();
  await expect(dialog.getByTestId("draft-quantity")).toHaveValue("0");
  await expect(dialog.getByText(russian.draftQuantityError, { exact: true })).toBeVisible();
  const audit = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(audit.violations).toEqual([]);
  await page.screenshot({ path: `../05-Test-Reports/stage-06-regression-${process.env.RS_BROWSER_PROJECT ?? "browser"}-draft-ru${process.env.RS_BROWSER_RUN ? `-${process.env.RS_BROWSER_RUN}` : ''}.png`, fullPage: true });
  await dialog.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole("button", { name: russian.newOrder, exact: true })).toBeFocused();
});

test("B2B context retains 30 accepted pairs, 22 ready and 8 processing without invented individual assets", async ({ page }) => {
  await openDemo(page, "/organizations");
  await entry(page, "/organizations/demo-organization-001").click();
  await expect(page.getByText(german.unitDemo, { exact: true })).toBeVisible();
  await entry(page, "/orders/demo-order-003").click();
  await expect(page.getByTestId("accepted-count")).toContainText("30");
  await expect(page.getByTestId("ready-count")).toContainText("22");
  await expect(page.getByTestId("working-count")).toContainText("8");
  await expect(page.getByText(german.batchNotice, { exact: true })).toBeVisible();
  await expect(page.getByText(german.paymentNotRecorded, { exact: true })).toBeVisible();
  await entry(page, "/processing").click();
  await expect(page.getByRole("table")).toBeVisible();
  await expect(page.getByRole("table")).toContainText("DEMO-WL-B6");
  await expect(page.getByRole("table")).toContainText("DEMO-WL-B7");
  await expect(page.getByRole("table")).toContainText(german.anonymousBatch);
  await page.screenshot({ path: `../05-Test-Reports/stage-06-regression-${process.env.RS_BROWSER_PROJECT ?? "browser"}-processing-de${process.env.RS_BROWSER_RUN ? `-${process.env.RS_BROWSER_RUN}` : ''}.png`, fullPage: true });
});

test("empty customer history, filtered empty result and planned module remain distinct", async ({ page }) => {
  await openDemo(page);
  await entry(page, "/customers/demo-customer-002").click();
  await expect(page.getByText(german.emptyTitle, { exact: true })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/customers$/);
  await expect(page.getByRole("heading", { level: 1, name: german.navCustomers, exact: true })).toBeVisible();
  await page.getByTestId("customer-search").fill("does-not-match-any-demo-customer");
  await expect(page.getByTestId("filtered-empty")).toBeVisible();
  await expect(page.getByText(german.noResultsTitle, { exact: true })).toBeVisible();
  await entry(page, "/invoices").click();
  await expect(page.getByRole("heading",{name:german.navInvoices,level:1})).toBeVisible();
  await expect(page.getByText(german.shDemo,{exact:true})).toBeVisible();
  await entry(page, "/communication").click();
  await expect(page.getByRole("heading",{name:german.navCommunication,level:1})).toBeVisible();
  await expect(page.getByText(german.shDemo,{exact:true})).toBeVisible();
  await expect(page.locator('input[type="password"]')).toHaveCount(0);
  await page.goto("/documents");
  await expect(page.getByTestId("planned-state")).toBeVisible();
});

test("controlled error and loading examples are explicit, resettable and preserve processing context", async ({ page }) => {
  await openDemo(page, "/processing");
  const workflow = page.getByLabel(german.workflow, { exact: true });
  await workflow.selectOption("ready");
  await expect(page.getByRole("table")).not.toContainText("DEMO-WL-B7");
  await page.getByText(german.demoStateLabel, { exact: true }).click();
  await page.getByRole("button", { name: german.showErrorExample, exact: true }).click();
  const error = page.getByTestId("error-state");
  await expect(error).toBeVisible();
  await expect(error.getByText(german.demoErrorDescription, { exact: true })).toBeVisible();
  await expect(workflow).toHaveValue("ready");
  await page.screenshot({ path: `../05-Test-Reports/stage-06-regression-${process.env.RS_BROWSER_PROJECT ?? "browser"}-error-de${process.env.RS_BROWSER_RUN ? `-${process.env.RS_BROWSER_RUN}` : ''}.png`, fullPage: true });
  await error.getByRole("button", { name: german.resetExample, exact: true }).click();
  await expect(error).not.toBeVisible();
  await page.getByRole("button", { name: german.stateLoading, exact: true }).click();
  const loading = page.getByTestId("loading-state");
  await expect(loading).toBeVisible();
  await expect(loading).toHaveAttribute("aria-busy", "true");
  await expect(loading.getByText(german.loadingDescription, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: german.resetExample, exact: true }).click();
  await expect(loading).not.toBeVisible();
  await expect(workflow).toHaveValue("ready");
  await expect(page.getByRole("table")).not.toContainText("DEMO-WL-B7");
});

test("mobile navigation is keyboard accessible, closes with Escape and returns focus", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/operations");
  const trigger = page.getByRole("button", { name: german.openNavigation, exact: true });
  await trigger.focus();
  await trigger.press("Enter");
  const drawer = page.getByRole("dialog");
  await expect(drawer).toBeVisible();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await drawer.press("Escape");
  await expect(drawer).not.toBeVisible();
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await trigger.press("Enter");
  await drawer.locator('a[href="/customers"]').click();
  await expect(page).toHaveURL(/\/customers$/);
  await expect(drawer).not.toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: german.navCustomers, exact: true })).toBeVisible();
});

test("dense DEMO table remains usable in short windows and at 200 percent text scale", async ({ page }) => {
  await openDemo(page, "/processing");
  for (const locale of ["de", "ru"] as const) {
    await page.getByRole("button", { name: locale === "de" ? german.germanLanguage : german.russianLanguage, exact: true }).click();
    for (const [width, height] of [[390, 844], [768, 1024], [1366, 768], [1440, 560], [1512, 982]] as const) {
      await page.setViewportSize({ width, height });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await expect(page.getByRole("table")).toBeVisible();
      const audit = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      expect(audit.violations).toEqual([]);
    }
  }
  await page.screenshot({ path: `../05-Test-Reports/stage-06-regression-${process.env.RS_BROWSER_PROJECT ?? "browser"}-processing-ru${process.env.RS_BROWSER_RUN ? `-${process.env.RS_BROWSER_RUN}` : ''}.png`, fullPage: true });
  // Text-only scaling is distinct from browser zoom; this proves 200% text reflow.
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.getByRole("table")).toBeVisible();
  await page.getByRole("button", { name: russian.demoDisable, exact: true }).click();
  await expect(page.getByRole("button", { name: russian.demoEnable, exact: true })).toBeVisible();
});


test("customer list return context survives B2C/B2B cross-navigation and organization order history", async ({ page }) => {
  await openDemo(page, "/organizations");
  await entry(page, "/organizations/demo-organization-001").click();
  await entry(page, "/orders").click();
  await entry(page, "/orders/demo-order-002").click();
  await page.getByRole("link", { name: german.backToCustomer }).click();
  await expect(page.getByRole("link", { name: german.backToList })).toHaveAttribute("href", "/customers");
  await page.getByRole("link", { name: german.backToList }).click();
  await page.getByTestId("customer-search").fill("DEMO-ORG");
  await page.getByTestId("customer-type-filter").selectOption("b2b");
  await entry(page, "/organizations/demo-organization-001").click();
  await expect(page).toHaveURL(/\/organizations\/demo-organization-001\?from=customers$/);
  await entry(page, "/orders/demo-order-003").click();
  await page.getByRole("link", { name: german.backToCustomer }).click();
  await expect(page.getByRole("link", { name: german.backToList })).toHaveAttribute("href", "/customers");
  await entry(page, "/organizations").click();
  await entry(page, "/organizations/demo-organization-001").click();
  await expect(page.getByRole("link", { name: german.backToList })).toHaveAttribute("href", "/organizations");
  await page.goBack();
  await page.goBack();
  await expect(page.getByRole("link", { name: german.backToList })).toHaveAttribute("href", "/customers");
  await page.getByRole("link", { name: german.backToList }).click();
  await expect(page).toHaveURL(/\/customers$/);
  await expect(page.getByTestId("customer-search")).toHaveValue("DEMO-ORG");
  await expect(page.getByTestId("customer-type-filter")).toHaveValue("b2b");
});

test("navigation dialog stays readable and keyboard accessible across the desktop breakpoint", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/operations");
  await page.getByRole("button", { name: german.openNavigation, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: german.navigationLabel, exact: true });
  await expect(dialog).toBeVisible();
  await page.setViewportSize({ width: 1512, height: 982 });
  await expect(dialog).toBeVisible();
  // F58: the dialog uses the colours of the rail; compared with the resolved token, not a fixed rgb (owner remark).
  const railText = await page.evaluate(() => { const probe = document.createElement("i"); probe.style.color = "var(--rs-os-color-rail-text)"; document.body.append(probe); const value = getComputedStyle(probe).color; probe.remove(); return value; });
  await expect(dialog.getByRole("link", { name: german.navOrders, exact: true })).toHaveCSS("color", railText);
  const audit = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(audit.violations).toEqual([]);
  const orders = dialog.getByRole("link", { name: german.navOrders, exact: true });
  await orders.focus();
  await expect(orders).toBeFocused();
  await orders.press("Enter");
  await expect(page).toHaveURL(/\/orders$/);
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: german.navOrders, exact: true })).toBeFocused();
});

test("pair quantities use correct German and Russian noun forms in the workspace", async ({ page }) => {
  await openDemo(page, "/orders");
  const firstOrderRow = page.getByRole("row").filter({ has: page.getByRole("link", { name: "DEMO-RS-001", exact: true }) });
  await expect(firstOrderRow.getByRole("cell").nth(2)).toHaveText("1 Paar");
  await page.getByRole("button", { name: german.russianLanguage, exact: true }).click();
  await expect(firstOrderRow.getByRole("cell").nth(2)).toHaveText("1 пара");
  const nextOrderRow = page.getByRole("row").filter({ has: page.getByRole("link", { name: "DEMO-RS-002", exact: true }) });
  await expect(nextOrderRow.getByRole("cell").nth(2)).toHaveText("2 пары");
});
