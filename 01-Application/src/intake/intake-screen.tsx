"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { Badge, Button, TextInput } from "@/components/ui/controls";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { useNavigationFocus } from "@/components/navigation/use-navigation-focus";
import { useLocalization } from "@/localization/localization-provider";
import { formatCurrency, formatDate } from "@/localization/formatting";
import type { Dictionary } from "@/localization/dictionaries/german";
import { defectKindLabel, defectKinds, defectSideLabel, defectSides, defectZoneLabel, defectZones, type VisitDefect } from "@/order-workspace/defect-location";
import { shoeBrands, shoeColors, shoeMaterials, shoeModels, shoeTypes, visitConditions, type ShoeOption } from "@/order-workspace/shoe-presets";
import { PHOTO_ACCEPT, PHOTO_MAX_BYTES } from "@/passport/photo-contract";
import { shelfZones } from "@/pickup/reception-shelves";
import { studioRateByCode } from "@/service-pricing/studio-price-list";
import { berlinInstant } from "@/shifts/work-calendar";
import { peekRestoredDraft, useConsumedDraft, useDraftSource } from "@/staff-access/draft-parking";
import type { CustomerPage, CustomerSummary } from "@/customer-workspace/customer-contract";
import type { IntakeAcceptResult, IntakeContext, IntakeDraftView, IntakeOffer, IntakePairInput, IntakePhoto, IntakeSaveResult, IntakeScanResult } from "./intake-contract";
import { rateCodes, rateSizes, shelfHasRoom, shelfLimit, suggestedRate, suggestedShelf, zoneForRate, type RateSize } from "./intake-rules";
import { json, useIntakeApi, type IntakeRequest } from "./use-intake-api";
import "./intake.css";

/**
 * S11 / F65 (owner decisions 13.12.2026): the intake of private customers' pairs on ONE screen. Sections are only
 * visual; nothing is hidden behind "next". Choices are buttons (radio and checkbox inputs, so arrows and Space work),
 * proposals (rate, shelf, due time) can be changed with one touch, and the draft is kept: pairs go to the draft order
 * in the background, the rest survives the lock (F78).
 */
type Customer = IntakeDraftView["customer"];
interface Pair extends IntakePairInput { rate: RateSize | null; extras: string[]; shelf: string | null; assetNumber: string | null }
interface Payment { choice: "paid" | "invoice" | null; source: "till" | "bank" | null; verified: boolean }
interface State {
  customer: Customer | null;
  orderId: string | null; version: number | null;
  pairs: Pair[]; active: string;
  payment: Payment; agreed: boolean;
}
const newKey = () => crypto.randomUUID();
const emptyPair = (from?: Pair): Pair => ({ key: newKey(), itemId: null, assetId: null, type: from?.type ?? "", brand: from?.brand ?? "", model: from?.model ?? "", size: from?.size ?? "",
  colors: from ? [...from.colors] : [], materials: from ? [...from.materials] : [], conditions: [], defects: [], rate: from?.rate ?? null, extras: [], shelf: null, assetNumber: null });
const initial = (): State => { const pair = emptyPair(); return { customer: null, orderId: null, version: null, pairs: [pair], active: pair.key, payment: { choice: null, source: null, verified: false }, agreed: false }; };
const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ""));
const label = (option: ShoeOption, locale: string) => option[locale === "ru" ? "ru" : "de"];
/** The fields of a pair that the draft order stores; rate, extras and shelf stay on the screen until "Accept". */
const storedPair = (pair: Pair): IntakePairInput => ({ key: pair.key, itemId: pair.itemId, assetId: pair.assetId, type: pair.type, brand: pair.brand, model: pair.model, size: pair.size,
  colors: pair.colors, materials: pair.materials, conditions: pair.conditions, defects: pair.defects });
/** Error codes with which the server refused the acceptance without changing anything. */
const refusals = new Set(["PRICE_CHANGED", "SHELF_FULL", "CONFLICT", "INVALID_INPUT", "NOT_AVAILABLE", "REVIEW_REQUIRED", "STALE_CONDITIONS", "CONDITIONS_INCOMPLETE", "DUPLICATE_ASSET", "EMPTY_ORDER", "DUPLICATE_SERVICE", "ARCHIVED", "FORBIDDEN"]);
const isParked = (value: unknown): value is State => !!value && typeof value === "object" && Array.isArray((value as State).pairs) && typeof (value as State).active === "string";

export function IntakeScreen() {
  const { locale, messages: m } = useLocalization();
  const api = useIntakeApi();
  const [context, setContext] = useState<IntakeContext | null>(null), [contextError, setContextError] = useState(false), [reloadContext, setReloadContext] = useState(0);
  const [state, setState] = useState<State>(() => { const parked = peekRestoredDraft("intake"); return isParked(parked) ? parked : initial(); });
  useConsumedDraft("intake");
  const [saving, setSaving] = useState<"idle" | "saving" | "saved" | "error">("idle"), [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ value: IntakeAcceptResult; command: string; body: unknown } | null>(null), [accepting, setAccepting] = useState(false);
  const [loadedPhotos, setPhotos] = useState<IntakePhoto[]>([]);
  const photos = state.orderId ? loadedPhotos : [];
  const search = useRef<HTMLInputElement>(null), acceptCommand = useRef<{ orderId: string; id: string; body: unknown } | null>(null);
  const latest = useRef(state); latest.current = state;

  useDraftSource("intake", () => { const now = latest.current; return now.customer || now.pairs.some(pair => pair.type || pair.assetId) ? now : null; });
  useNavigationFocus("intake", search, !state.customer);
  // T-004: the search takes the focus in the commit that shows it, so a scanner's first characters are not lost.
  const loaded = !!context;
  useLayoutEffect(() => { if (!state.customer) search.current?.focus({ preventScroll: true }); }, [state.customer]);
  // With the customer chosen, and for each new pair, the keyboard continues at the type of the open pair.
  const customerId = state.customer?.id;
  useLayoutEffect(() => {
    if (!loaded || !customerId) return;
    const pair = latest.current.pairs.find(entry => entry.key === latest.current.active);
    if (pair && !pair.type && !pair.assetId) document.getElementById(`pair-${pair.key}-type`)?.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true });
  }, [loaded, customerId, state.active]);

  useEffect(() => {
    const controller = new AbortController();
    json<IntakeContext>(api("/api/intake", { action: "context" }, { signal: controller.signal })).then(value => { setContext(value); setContextError(false); })
      .catch(() => { if (!controller.signal.aborted) setContextError(true); });
    const timer = window.setInterval(() => setReloadContext(n => n + 1), 120_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [api, reloadContext]);

  const update = useCallback((patch: Partial<State> | ((current: State) => Partial<State>)) => setState(current => ({ ...current, ...(typeof patch === "function" ? patch(current) : patch) })), []);
  const updatePair = useCallback((key: string, patch: Partial<Pair>) => setState(current => ({ ...current, pairs: current.pairs.map(pair => pair.key === key ? { ...pair, ...patch } : pair) })), []);

  // Background save: the stored fields of the pairs go to the draft order; services, shelves and payment stay on screen.
  const stored = useMemo(() => JSON.stringify(state.pairs.map(storedPair)), [state.pairs]);
  // Saves run one after another: a photo button pressed while the autosave runs waits for it and sends the new version
  // (owner report 14.12.2026: two saves with the same version, the second refused, showed "not found" under the camera).
  const inFlight = useRef<Promise<unknown> | null>(null);
  const saveNow = useCallback(async (): Promise<State | null> => {
    while (inFlight.current) await inFlight.current.catch(() => undefined);
    const run = saveOnce();
    inFlight.current = run;
    try { return await run; } finally { if (inFlight.current === run) inFlight.current = null; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, locale]);
  const saveOnce = async (): Promise<State | null> => {
    const current = latest.current;
    if (!current.customer) return current;
    const pairs = current.pairs.map(storedPair);
    setSaving("saving");
    try {
      const saved = await json<IntakeSaveResult>(api("/api/intake", { action: "save", orderId: current.orderId, expectedVersion: current.version, customerId: current.customer.id, locale, pairs }));
      const ids = new Map(saved.items.map(item => [item.key, item.itemId]));
      // React may run the updater later; the caller (photo upload, accept) gets the same result computed here.
      const merge = (now: State): State => ({ ...now, orderId: saved.orderId || now.orderId, version: saved.orderId ? saved.version : now.version, pairs: now.pairs.map(pair => ids.has(pair.key) ? { ...pair, itemId: ids.get(pair.key)! } : pair) });
      const next = merge(latest.current);
      latest.current = next;
      setState(merge);
      setSaving("saved"); setError(null);
      return next;
    } catch (caught) {
      setSaving("error"); setError(caught instanceof Error ? caught.message : "UNKNOWN");
      return null;
    }
  };
  useEffect(() => {
    if (!state.customer || result) return;
    const timer = window.setTimeout(() => void saveNow(), 500);
    return () => window.clearTimeout(timer);
  }, [stored, state.customer, saveNow, result]);

  useEffect(() => {
    if (!state.orderId) return;
    const controller = new AbortController();
    json<IntakeDraftView>(api("/api/intake", { action: "draft", orderId: state.orderId }, { signal: controller.signal })).then(view => setPhotos([...view.photos])).catch(() => undefined);
    return () => controller.abort();
  }, [api, state.orderId]);

  const offers = useMemo(() => new Map((context?.offers ?? []).map(offer => [offer.code, offer])), [context]);
  const rateOf = useCallback((pair: Pair) => pair.rate ?? (context ? suggestedRate(pair.type, pair.size, context.rateMap) : null), [context]);
  const shelves = useMemo(() => {
    const result = new Map<string, string | null>();
    if (!context) return result;
    const taken: Record<string, number> = {};
    for (const pair of state.pairs) if (pair.shelf) taken[pair.shelf] = (taken[pair.shelf] ?? 0) + 1;
    for (const zone of ["A", "B"] as const) {
      // A pair gets a shelf once its type (or passport) is known; an empty pair takes no room.
      const members = state.pairs.filter(pair => !pair.shelf && (pair.type || pair.assetId) && zoneForRate(rateOf(pair)) === zone);
      if (!members.length) continue;
      const together = suggestedShelf(zone, members.length, context.occupied, context.capacity, taken);
      for (const pair of members) {
        const shelf = together ?? suggestedShelf(zone, 1, context.occupied, context.capacity, taken);
        result.set(pair.key, shelf);
        if (shelf) taken[shelf] = (taken[shelf] ?? 0) + 1;
      }
    }
    for (const pair of state.pairs) if (pair.shelf) result.set(pair.key, pair.shelf);
    return result;
  }, [context, state.pairs, rateOf]);

  const lines = state.pairs.map(pair => {
    const rate = rateOf(pair), base = rate ? offers.get(rateCodes[rate]) : undefined;
    return { pair, rate, base, extras: pair.extras.map(code => offers.get(code)).filter((offer): offer is IntakeOffer => !!offer) };
  });
  const total = useMemo(() => {
    let cents = lines.reduce((sum, line) => sum + (line.base?.grossCents ?? 0) + line.extras.reduce((part, extra) => part + extra.grossCents, 0), 0);
    // The studio's family price: exactly four pairs on the same rate (price list A2), as the pricing service computes it.
    for (const size of rateSizes) {
      const group = lines.filter(line => line.rate === size && line.base), rate = studioRateByCode.get(rateCodes[size]);
      if (group.length === 4 && rate?.familyCents && group.every(line => line.base!.grossCents === rate.cents)) cents += rate.familyCents - group.length * rate.cents!;
    }
    return cents;
  }, [lines]);
  const family = rateSizes.some(size => lines.filter(line => line.rate === size && line.base).length === 4);

  const missing: { text: string; target: string }[] = [];
  if (!state.customer) missing.push({ text: m.inMissingCustomer, target: "intake-search" });
  if (context && !context.offers.length) missing.push({ text: m.inMissingPriceList, target: "intake-search" });
  state.pairs.forEach((pair, index) => {
    const n = index + 1;
    if (!pair.type && !pair.assetId) missing.push({ text: fill(m.inMissingType, { n }), target: `pair-${pair.key}-type` });
    if (!pair.conditions.length) missing.push({ text: fill(m.inMissingCondition, { n }), target: `pair-${pair.key}-condition` });
    if ((pair.type || pair.assetId) && !lines[index]?.base) missing.push({ text: fill(m.inMissingRate, { n }), target: `pair-${pair.key}-rate` });
    if ((pair.type || pair.assetId) && !shelves.get(pair.key)) missing.push({ text: fill(m.inMissingShelf, { n }), target: `pair-${pair.key}-shelf` });
  });
  if (!state.payment.choice) missing.push({ text: m.inMissingPayment, target: "intake-payment" });
  if (state.payment.choice === "paid" && (!state.payment.source || !state.payment.verified)) missing.push({ text: m.inMissingPaid, target: "intake-payment" });
  if (!state.agreed) missing.push({ text: m.inMissingAgreement, target: "intake-agreement" });
  const pending = state.pairs.some(pair => !pair.itemId) || saving === "saving";
  const ready = !!context && !missing.length && !accepting && !result;

  async function accept() {
    if (!ready || !context) return;
    setAccepting(true); setError(null);
    // The answer to an earlier "Accept" was lost: the same command goes again unchanged (the server may have accepted it).
    const pending = acceptCommand.current;
    if (pending && pending.orderId === latest.current.orderId) { await finish(pending.id, pending.body); return; }
    const current = (await saveNow()) ?? null;
    if (!current?.orderId || current.version === null || current.pairs.some(pair => !pair.itemId)) { setAccepting(false); return; }
    const command = crypto.randomUUID();
    const body = {
      action: "accept", commandId: command, orderId: current.orderId, expectedVersion: current.version, locale,
      shelves: Object.fromEntries(current.pairs.map(pair => [pair.itemId!, shelves.get(pair.key)!])),
      services: Object.fromEntries(current.pairs.map(pair => { const line = lines.find(entry => entry.pair.key === pair.key)!; return [pair.itemId!, [line.base!.priceVersionId, ...line.extras.map(extra => extra.priceVersionId)]]; })),
      agreementConfirmed: true, payment: current.payment.choice === "paid" ? { choice: "paid", source: current.payment.source } : { choice: "invoice" }, expectedGrossCents: total,
    };
    acceptCommand.current = { orderId: current.orderId, id: command, body };
    await finish(command, body);
  }
  async function finish(command: string, body: unknown) {
    setAccepting(true);
    try { setResult({ value: await json<IntakeAcceptResult>(api("/api/intake", body)), command, body }); }
    catch (caught) {
      const code = caught instanceof Error ? caught.message : "UNKNOWN";
      setError(code);
      // A refusal of the server leaves the draft as it was: the next "Accept" is a new command with the corrected input.
      if (refusals.has(code)) acceptCommand.current = null;
      if (code === "PRICE_CHANGED" || code === "SHELF_FULL") setReloadContext(n => n + 1);
    }
    finally { setAccepting(false); }
  }
  function next() { acceptCommand.current = null; setResult(null); setState(initial()); setPhotos([]); setError(null); setSaving("idle"); setReloadContext(n => n + 1); }
  async function cancel() {
    const current = latest.current;
    if (current.orderId && current.version !== null) {
      try { await api("/api/intake", { action: "cancel", orderId: current.orderId, expectedVersion: current.version }); } catch (caught) { setError(caught instanceof Error ? caught.message : "UNKNOWN"); return; }
    }
    next();
  }
  async function resume(orderId: string) {
    try {
      const view = await json<IntakeDraftView>(api("/api/intake", { action: "draft", orderId }));
      const pairs = view.pairs.map(pair => ({ ...pair, rate: null, extras: [], shelf: null }));
      setState({ ...initial(), customer: view.customer, orderId: view.orderId, version: view.version, pairs, active: pairs[0]?.key ?? "" });
      setPhotos([...view.photos]);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "UNKNOWN"); }
  }
  const addPair = useCallback((copy: boolean) => setState(current => {
    const source = copy ? current.pairs.find(pair => pair.key === current.active) : undefined;
    const pair = emptyPair(source && !source.assetId ? source : undefined);
    return { ...current, pairs: [...current.pairs, pair], active: pair.key };
  }), []);
  const removePair = (key: string) => setState(current => {
    const pairs = current.pairs.filter(pair => pair.key !== key);
    const kept = pairs.length ? pairs : [emptyPair()];
    return { ...current, pairs: kept, active: current.active === key ? kept.at(-1)!.key : current.active };
  });

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && latest.current.customer) { event.preventDefault(); void accept(); }
      else if (event.altKey && event.code === "KeyN" && latest.current.customer) { event.preventDefault(); addPair(false); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // The search is there from the first frame (T-004): a scanner's characters are kept while prices and shelves load.
  const header = <>
    <header className="intake-head">
      <div><p className="eyebrow">{m.inEyebrow}</p><h1 id="page-heading" tabIndex={-1}>{state.customer ? fill(m.inHeadingCustomer, { name: state.customer.displayName }) : m.navIntake}</h1></div>
      <p className="intake-save" role="status" aria-live="polite" data-state={saving}>{saving === "saving" ? m.inSaving : saving === "saved" ? m.inSaved : saving === "error" ? m.inSaveFailed : m.inDraftHint}</p>
    </header>
  </>;
  const customerSection = <CustomerSection api={api} customer={state.customer} searchRef={search} locked={!!state.orderId}
          onCustomer={customer => update({ customer })} onScan={scanned => setState(current => {
            const pair: Pair = { ...scanned.pair, key: newKey(), rate: null, extras: [], shelf: null };
            const empty = current.pairs.filter(entry => entry.type || entry.assetId);
            if (current.customer && current.customer.id !== scanned.customer.id) return current;
            return { ...current, customer: scanned.customer, pairs: [...empty, pair], active: pair.key };
          })} onClear={() => update({ customer: null })} />;
  // Same wrappers as the full screen, so the search (and what was typed in it) stays mounted when the context arrives.
  if (!context) return <div className="intake" data-testid="intake-screen">
    {header}
    {null}
    <div className="intake-grid">
      <div className="intake-form">
        {customerSection}
        {contextError ? <ErrorState title={m.inLoadError} description={m.inLoadErrorHelp} action={<Button variant="secondary" onClick={() => setReloadContext(n => n + 1)}>{m.retry}</Button>} /> : <LoadingState title={m.inLoading} description={m.navIntakeHint} />}
      </div>
    </div>
  </div>;

  const dueText = formatDate(berlinInstant(context.due.date, context.due.minutes), locale, { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const busyMasters = context.load.atRisk + context.load.overdue;

  return <div className="intake" data-testid="intake-screen">
    {header}
    {!state.customer && context.drafts.length > 0 && <section className="intake-drafts" aria-label={m.inDrafts}>
      <h2>{fill(m.inDraftsCount, { n: context.drafts.length })}</h2>
      <ul>{context.drafts.map(entry => <li key={entry.orderId}><Button variant="secondary" onClick={() => void resume(entry.orderId)}>
        {entry.customerName} · {entry.customerNumber} · {fill(m.inPairsCount, { n: entry.pairs })} · {formatDate(entry.updatedAt, locale, { dateStyle: "short", timeStyle: "short" })}</Button></li>)}</ul>
    </section>}
    <div className="intake-grid">
      <div className="intake-form">
        {customerSection}
        {state.pairs.map((pair, index) => <PairSection key={pair.key} pair={pair} index={index} active={pair.key === state.active} context={context}
          rate={rateOf(pair)} suggested={suggestedRate(pair.type, pair.size, context.rateMap)} shelf={shelves.get(pair.key) ?? null} offers={offers}
          photos={photos.filter(photo => photo.itemId === pair.itemId)} orderId={state.orderId} api={api}
          onOpen={() => update({ active: pair.key })} onChange={patch => updatePair(pair.key, patch)} onRemove={() => removePair(pair.key)} onCopy={() => addPair(true)}
          ensureSaved={async () => { const saved = await saveNow(); return saved?.pairs.find(entry => entry.key === pair.key)?.itemId ? { orderId: saved.orderId!, itemId: saved.pairs.find(entry => entry.key === pair.key)!.itemId! } : null; }}
          onPhotos={change => setPhotos(change)} />)}
        <div className="intake-add"><Button variant="secondary" disabled={!state.customer} onClick={() => addPair(false)} aria-keyshortcuts="Alt+N">{m.inAddPair} <kbd>⌥N</kbd></Button></div>
      </div>
      <aside className="intake-summary" aria-label={m.inSummary}>
        <h2>{m.inSummary}</h2>
        <ol className="intake-lines">{lines.map((line, index) => <li key={line.pair.key}>
          <p className="intake-line-title"><strong>{index + 1}</strong> {pairTitle(line.pair, locale, m)} <span className="intake-shelf">{shelves.get(line.pair.key) ?? "—"}</span></p>
          {line.base ? <p className="intake-line-row"><span>{locale === "ru" ? line.base.nameRu : line.base.nameDe}</span><span>{m.inFrom} {formatCurrency(line.base.grossCents / 100, locale)}</span></p> : null}
          {line.extras.map(extra => <p key={extra.code} className="intake-line-row"><span>+ {locale === "ru" ? extra.nameRu : extra.nameDe}</span><span>{m.inFrom} {formatCurrency(extra.grossCents / 100, locale)}</span></p>)}
        </li>)}</ol>
        <div className="intake-total" data-testid="intake-total"><span>{m.inTotal}</span><strong>{m.inFrom} {formatCurrency(total / 100, locale)}</strong></div>
        <p className="field-help">{m.inVatIncluded}{family ? " · " + m.inFamilyPrice : ""}</p>
        <p className="field-help intake-ab">{m.inPriceFrom}</p>
        <div className="intake-due" data-testid="intake-due"><span>{m.inReady}</span><strong>{dueText}</strong><span className="field-help">{fill(m.inDueRule, { n: context.serviceDays })}</span></div>
        {(busyMasters > 0 || context.load.dryBox === "full" || context.load.dryBox === "out") && <div className="intake-warning" role="note" data-testid="intake-load-warning">
          {busyMasters > 0 && <p>{fill(m.inLoadMasters, { n: busyMasters })}</p>}
          {context.load.dryBox === "full" && <p>{m.inLoadDryFull}</p>}
          {context.load.dryBox === "out" && <p>{m.inLoadDryOut}</p>}
        </div>}
        <fieldset className="intake-chips" id="intake-payment"><legend>{m.inPayment}</legend>
          <Chip type="radio" name="intake-payment" checked={state.payment.choice === "paid"} onChange={() => update({ payment: { ...state.payment, choice: "paid" } })}>{m.inPrepaid}</Chip>
          <Chip type="radio" name="intake-payment" checked={state.payment.choice === "invoice"} onChange={() => update({ payment: { choice: "invoice", source: null, verified: false } })}>{m.inPayAtPickup}</Chip>
        </fieldset>
        {state.payment.choice === "paid" && <fieldset className="intake-chips"><legend>{m.inPaidHow}</legend>
          <Chip type="radio" name="intake-source" checked={state.payment.source === "till"} onChange={() => update({ payment: { ...state.payment, source: "till" } })}>{m.inPaidTill}</Chip>
          <Chip type="radio" name="intake-source" checked={state.payment.source === "bank"} onChange={() => update({ payment: { ...state.payment, source: "bank" } })}>{m.inPaidBank}</Chip>
          <label className="intake-check"><input type="checkbox" checked={state.payment.verified} onChange={event => update({ payment: { ...state.payment, verified: event.target.checked } })} /> {m.inPaidVerified}</label>
        </fieldset>}
        {!context.issuerReady && <p className="field-help">{m.inIssuerMissing}</p>}
        <label className="intake-check intake-agree" id="intake-agreement"><input type="checkbox" data-testid="intake-agreement" checked={state.agreed} onChange={event => update({ agreed: event.target.checked })} /> {m.inAgreement}</label>
        {missing.length > 0 && !result && <div className="intake-missing" data-testid="intake-missing"><p>{m.inMissing}</p><ul>{missing.map(entry => <li key={entry.text}>
          <button type="button" className="link-button" onClick={() => document.getElementById(entry.target)?.querySelector<HTMLElement>("input,button,select")?.focus() ?? document.getElementById(entry.target)?.focus()}>{entry.text}</button></li>)}</ul></div>}
        {error && <p className="field-error" role="alert">{errorText(error, m)}</p>}
        {!result && <Button className="intake-accept" data-testid="intake-accept" disabled={!ready || pending && saving === "saving"} aria-keyshortcuts="Meta+Enter Control+Enter" onClick={() => void accept()}>
          {accepting ? m.inAccepting : m.inAccept} <kbd>⌘↵</kbd></Button>}
        {result && <AcceptedPanel result={result.value} messages={m} locale={locale} onRetry={() => void finish(result.command, result.body)} retrying={accepting} onNext={next} />}
        {!result && (state.customer || state.orderId) && <Button variant="ghost" onClick={() => void cancel()}>{m.inCancel}</Button>}
      </aside>
    </div>
  </div>;
}

function errorText(code: string, m: Dictionary) {
  return code === "PRICE_CHANGED" ? m.inErrorPrice : code === "SHELF_FULL" ? m.inErrorShelf : code === "CONFLICT" || code === "REVIEW_REQUIRED" ? m.inErrorConflict
    : code === "ASSET_ACTIVE" ? m.inErrorAssetActive : code === "NOT_AVAILABLE" ? m.inErrorNotAvailable : code === "INVALID_PHOTO" ? m.ppBadPhoto
    : code === "NEEDS_TYPE" ? m.inPhotoNeedsType : code === "NOT_SAVED" ? m.inPairNotSaved : code === "CAMERA_NOT_STARTED" ? m.ppCameraNotStarted : code === "DEVICE_UNAVAILABLE" ? m.ppCaptureUnavailable : code === "DEVICE_BUSY" ? m.ppDeviceBusy : code === "DUPLICATE_REVIEW_REQUIRED" ? m.inDuplicate : m.inErrorGeneric;
}
function pairTitle(pair: Pair, locale: string, m: Dictionary) {
  const type = shoeTypes.find(entry => entry.key === pair.type);
  return [pair.assetNumber, type ? label(type, locale) : m.inPairUnnamed, pair.brand, pair.size].filter(Boolean).join(" · ");
}

function Chip({ type, name, checked, onChange, children, disabled }: { type: "radio" | "checkbox"; name: string; checked: boolean; onChange: () => void; children: ReactNode; disabled?: boolean }) {
  return <label className="intake-chip" data-checked={checked || undefined}><input type={type} name={name} checked={checked} disabled={disabled} onChange={onChange} /><span>{children}</span></label>;
}
function ChipGroup({ id, legend, children }: { id?: string; legend: string; children: ReactNode }) {
  return <fieldset className="intake-chips" id={id}><legend>{legend}</legend>{children}</fieldset>;
}

function CustomerSection({ api, customer, searchRef, locked, onCustomer, onScan, onClear }: { api: IntakeRequest; customer: Customer | null; searchRef: RefObject<HTMLInputElement | null>; locked: boolean;
  onCustomer: (customer: Customer) => void; onScan: (scan: IntakeScanResult) => void; onClear: () => void }) {
  const { locale, messages: m } = useLocalization();
  const [query, setQuery] = useState(""), [results, setFound] = useState<CustomerSummary[]>([]), [highlight, setHighlight] = useState(0);
  const [creating, setCreating] = useState<{ name: string; phone: string; email: string } | null>(null), [problem, setProblem] = useState<string | null>(null), [duplicate, setDuplicate] = useState(false);
  const scanned = /^AS-\d{6,12}$/i.test(query.trim());
  useEffect(() => {
    if (customer || scanned || query.trim().length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => json<CustomerPage<CustomerSummary>>(api("/api/customer-workspace/search", { kind: "B2C", query: query.trim(), limit: 6 }, { signal: controller.signal }))
      .then(page => { setFound([...page.items]); setHighlight(0); }).catch(() => undefined), 150);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [api, customer, query, scanned]);
  const found = customer || scanned || query.trim().length < 2 ? [] : results;
  const choose = (row: CustomerSummary) => { onCustomer({ id: row.id, number: row.number, displayName: row.displayName, phone: row.phone, version: row.version }); setQuery(""); setFound([]); };
  const startNew = () => {
    const text = query.trim(), phone = /^[+\d][\d\s/()-]{4,}$/.test(text);
    setCreating({ name: phone ? "" : text, phone: phone ? text : "", email: "" }); setProblem(null); setDuplicate(false);
  };
  async function scan() {
    try { onScan(await json<IntakeScanResult>(api("/api/intake", { action: "scan", code: query.trim() }))); setQuery(""); setProblem(null); }
    catch (caught) { setProblem(errorText(caught instanceof Error ? caught.message : "", m)); }
  }
  async function create(allowDuplicate = false) {
    if (!creating?.name.trim()) { setProblem(m.inNameRequired); return; }
    try {
      const body = { commandId: crypto.randomUUID(), displayName: creating.name.trim(), phone: creating.phone.trim() || null, email: creating.email.trim() || null, ...(allowDuplicate ? { allowPossibleDuplicate: true } : {}) };
      const created = await json<{ accountId: string; number?: string; version?: number }>(api("/api/customer-workspace/create-private", body));
      const page = await json<CustomerPage<CustomerSummary>>(api("/api/customer-workspace/search", { kind: "B2C", query: creating.name.trim(), limit: 20 }));
      const row = page.items.find(item => item.id === created.accountId);
      if (row) choose(row);
      setCreating(null);
    } catch (caught) {
      const code = caught instanceof Error ? caught.message : "";
      setDuplicate(code === "DUPLICATE_REVIEW_REQUIRED"); setProblem(errorText(code, m));
    }
  }
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") { event.preventDefault(); setHighlight(index => Math.min(index + 1, found.length - 1)); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setHighlight(index => Math.max(index - 1, 0)); }
    else if (event.key === "Enter") {
      event.preventDefault();
      if (scanned) void scan();
      // Only ⌘↵ creates a customer: a scanned K-number without a match must not become a name.
      else if ((event.metaKey || event.ctrlKey) && query.trim()) startNew();
      else if (found[highlight]) choose(found[highlight]);
    }
  };
  if (customer) return <section className="intake-section intake-customer" aria-labelledby="intake-customer-title">
    <h2 id="intake-customer-title" className="intake-section-title">{m.inCustomer}</h2>
    <p className="intake-customer-card" data-testid="intake-customer"><strong>{customer.displayName}</strong> · {customer.number}{customer.phone ? " · " + customer.phone : ""}</p>
    {!locked && <Button variant="ghost" onClick={onClear}>{m.inChangeCustomer}</Button>}
    {locked && <p className="field-help">{m.inCustomerLocked}</p>}
  </section>;
  const listId = "intake-customer-results";
  return <section className="intake-section intake-customer" aria-labelledby="intake-customer-title">
    <h2 id="intake-customer-title" className="intake-section-title">{m.inCustomer}</h2>
    <div id="intake-search">
      <label className="sr-only" htmlFor="intake-search-input">{m.inSearchLabel}</label>
      <input ref={searchRef} className="input" id="intake-search-input" type="search" role="combobox" aria-expanded={found.length > 0} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={found[highlight] ? `intake-result-${found[highlight]!.id}` : undefined} autoComplete="off" placeholder={m.inSearchPlaceholder} data-testid="intake-search"
        value={query} onChange={event => { setQuery(event.target.value); setProblem(null); }} onKeyDown={onKey} />
    </div>
    <ul id={listId} role="listbox" className="intake-results" aria-label={m.inSearchLabel}>
      {found.map((row, index) => <li key={row.id} id={`intake-result-${row.id}`} role="option" aria-selected={index === highlight} onMouseDown={event => { event.preventDefault(); choose(row); }}>
        <strong>{row.displayName}</strong> · {row.number}{row.phone ? " · " + row.phone : ""}{index === highlight && <kbd>↵</kbd>}</li>)}
    </ul>
    {scanned && <p className="field-help">{m.inScanHint}</p>}
    {!creating && query.trim().length > 0 && !scanned && <Button variant="secondary" onClick={startNew} data-testid="intake-new-customer">{fill(m.inNewCustomer, { query: query.trim() })} <kbd>⌘↵</kbd></Button>}
    {creating && <form className="intake-new-customer" onSubmit={event => { event.preventDefault(); void create(); }}>
      <label><span>{m.inNewName}</span><TextInput autoFocus value={creating.name} onChange={event => setCreating({ ...creating, name: event.target.value })} data-testid="intake-new-name" /></label>
      <label><span>{m.inNewPhone}</span><TextInput inputMode="tel" value={creating.phone} onChange={event => setCreating({ ...creating, phone: event.target.value })} data-testid="intake-new-phone" /></label>
      <label><span>{m.inNewEmail}</span><TextInput inputMode="email" value={creating.email} onChange={event => setCreating({ ...creating, email: event.target.value })} /></label>
      <div className="intake-new-actions"><Button type="submit" data-testid="intake-create-customer">{m.inCreateCustomer} <kbd>↵</kbd></Button>
        {duplicate && <Button type="button" variant="secondary" onClick={() => void create(true)}>{m.inCreateAnyway}</Button>}
        <Button type="button" variant="ghost" onClick={() => setCreating(null)}>{m.cancel}</Button></div>
    </form>}
    {problem && <p className="field-error" role="alert">{problem}</p>}
    <p className="field-help">{locale === "ru" ? m.inSearchHelp : m.inSearchHelp}</p>
  </section>;
}

function PairSection({ pair, index, active, context, rate, suggested, shelf, offers, photos, orderId, api, onOpen, onChange, onRemove, onCopy, ensureSaved, onPhotos }: {
  pair: Pair; index: number; active: boolean; context: IntakeContext; rate: RateSize | null; suggested: RateSize | null; shelf: string | null; offers: Map<string, IntakeOffer>;
  photos: IntakePhoto[]; orderId: string | null; api: IntakeRequest; onOpen: () => void; onChange: (patch: Partial<Pair>) => void; onRemove: () => void; onCopy: () => void;
  ensureSaved: () => Promise<{ orderId: string; itemId: string } | null>; onPhotos: (photos: IntakePhoto[]) => void }) {
  const { locale, messages: m } = useLocalization();
  const n = index + 1, id = (part: string) => `pair-${pair.key}-${part}`;
  const toggle = (list: readonly string[], key: string, max = 4): string[] => list.includes(key) ? list.filter(entry => entry !== key) : list.length >= max ? [...list] : [...list, key];
  const soiling = visitConditions.filter(option => option.group === "soiling"), others = visitConditions.filter(option => !option.group);
  const setCondition = (option: ShoeOption) => onChange({ conditions: option.group
    ? [...pair.conditions.filter(key => !soiling.some(entry => entry.key === key)), ...(pair.conditions.includes(option.key) ? [] : [option.key])]
    : toggle(pair.conditions, option.key, visitConditions.length) });
  const title = pairTitle(pair, locale, m);
  if (!active) return <section className="intake-section intake-pair-collapsed" aria-label={fill(m.inPairN, { n })}>
    <button type="button" className="intake-pair-summary" onClick={onOpen} data-testid={`intake-pair-${n}`}>
      <strong>{fill(m.inPairN, { n })}</strong> · {title} · {rate ?? "—"} · {shelf ?? "—"}{photos.length ? ` · ${fill(m.inPhotosCount, { n: photos.length })}` : ""}</button>
  </section>;
  const zoneShelves = shelfZones.flatMap(zone => zone.numbers as readonly string[]);
  return <section className="intake-section intake-pair" aria-labelledby={id("title")} data-testid={`intake-pair-${n}`}>
    <div className="intake-pair-head">
      <h2 id={id("title")} className="intake-section-title">{fill(m.inPairN, { n })}{pair.assetNumber ? ` · ${pair.assetNumber}` : ""}</h2>
      <span><Button variant="ghost" onClick={onCopy} disabled={!pair.type || !!pair.assetId}>{m.inSameAgain}</Button><Button variant="ghost" onClick={onRemove} aria-label={fill(m.inRemovePair, { n })}>×</Button></span>
    </div>
    {pair.assetId ? <p className="field-help">{fill(m.inRepeatVisit, { asset: pair.assetNumber ?? "" })}</p> : <>
      <ChipGroup id={id("type")} legend={m.inType}>{shoeTypes.map(type => <Chip key={type.key} type="radio" name={id("type")} checked={pair.type === type.key} onChange={() => onChange({ type: type.key, rate: null })}>{label(type, locale)}</Chip>)}</ChipGroup>
      <div className="intake-fields">
        <label><span>{m.inBrand}</span><TextInput list={id("brands")} value={pair.brand} autoComplete="off" onChange={event => onChange({ brand: event.target.value })} /></label>
        <datalist id={id("brands")}>{shoeBrands.map(brand => <option key={brand} value={brand} />)}</datalist>
        <label><span>{m.inSize}</span><TextInput inputMode="decimal" value={pair.size} autoComplete="off" onChange={event => onChange({ size: event.target.value, rate: null })} data-testid={`intake-size-${n}`} /></label>
        <label><span>{m.inModel}</span><TextInput list={id("models")} value={pair.model} autoComplete="off" onChange={event => onChange({ model: event.target.value })} /></label>
        <datalist id={id("models")}>{(shoeModels[pair.brand] ?? []).map(model => <option key={model} value={model} />)}</datalist>
      </div>
      <ChipGroup legend={m.inColor}>{shoeColors.map(color => <Chip key={color.key} type="checkbox" name={id("color")} checked={pair.colors.includes(color.key)} onChange={() => onChange({ colors: toggle(pair.colors, color.key) })}>{label(color, locale)}</Chip>)}</ChipGroup>
      <ChipGroup legend={m.inMaterial}>{shoeMaterials.map(material => <Chip key={material.key} type="checkbox" name={id("material")} checked={pair.materials.includes(material.key)} onChange={() => onChange({ materials: toggle(pair.materials, material.key) })}>{label(material, locale)}</Chip>)}</ChipGroup>
    </>}
    <ChipGroup id={id("condition")} legend={m.inCondition}>
      {soiling.map(option => <Chip key={option.key} type="radio" name={id("soiling")} checked={pair.conditions.includes(option.key)} onChange={() => setCondition(option)}>{label(option, locale)}</Chip>)}
      {others.map(option => <Chip key={option.key} type="checkbox" name={id("other")} checked={pair.conditions.includes(option.key)} onChange={() => setCondition(option)}>{label(option, locale)}</Chip>)}
    </ChipGroup>
    <Defects defects={pair.defects} onChange={defects => onChange({ defects })} name={id("defect")} />
    <Photos pair={pair} n={n} photos={photos} orderId={orderId} api={api} ensureSaved={ensureSaved} onPhotos={onPhotos} />
    <ChipGroup id={id("rate")} legend={m.inServices}>
      {rateSizes.map(size => { const offer = offers.get(rateCodes[size]); return offer && <Chip key={size} type="radio" name={id("rate")} checked={rate === size} onChange={() => onChange({ rate: size })}>
        {locale === "ru" ? offer.nameRu : offer.nameDe} · {m.inFrom} {formatCurrency(offer.grossCents / 100, locale)}{suggested === size && <Badge tone="info">{m.inSuggested}</Badge>}</Chip>; })}
      {[...offers.values()].filter(offer => offer.kind === "extra").map(offer => <Chip key={offer.code} type="checkbox" name={id("extra")} checked={pair.extras.includes(offer.code)} onChange={() => onChange({ extras: toggle(pair.extras, offer.code) })}>
        + {locale === "ru" ? offer.nameRu : offer.nameDe} · {m.inFrom} {formatCurrency(offer.grossCents / 100, locale)}</Chip>)}
    </ChipGroup>
    <div className="intake-shelf-row" id={id("shelf")}>
      <label><span>{m.inShelf}</span>
        <select className="input" value={pair.shelf ?? ""} data-testid={`intake-shelf-${n}`} onChange={event => onChange({ shelf: event.target.value || null })}>
          <option value="">{shelf && !pair.shelf ? fill(m.inShelfSuggested, { shelf }) : m.inShelfNone}</option>
          {zoneShelves.filter(entry => shelfHasRoom(entry, 1, context.occupied, context.capacity) || entry === pair.shelf).map(entry =>
            <option key={entry} value={entry}>{fill(m.inShelfOption, { shelf: entry, used: context.occupied[entry] ?? 0, max: shelfLimit(context.capacity, entry) })}</option>)}
        </select></label>
      {!shelf && <p className="field-error">{m.inShelfFull}</p>}
    </div>
  </section>;
}

function Defects({ defects, onChange, name }: { defects: readonly VisitDefect[]; onChange: (defects: VisitDefect[]) => void; name: string }) {
  const { messages: m } = useLocalization();
  const [draft, setDraft] = useState<{ kind: VisitDefect["kind"] | ""; zone: VisitDefect["zone"] | "" } | null>(null);
  const add = (side: VisitDefect["side"]) => { if (draft?.kind && draft.zone) { onChange([...defects, { kind: draft.kind, zone: draft.zone, side }]); setDraft(null); } };
  return <fieldset className="intake-chips intake-defects"><legend>{m.inDefects}</legend>
    {defects.map((defect, index) => <span key={index} className="intake-defect">{m[defectKindLabel[defect.kind]]} · {m[defectZoneLabel[defect.zone]]} · {m[defectSideLabel[defect.side]]}
      <button type="button" aria-label={fill(m.inRemoveDefect, { n: index + 1 })} onClick={() => onChange(defects.filter((_, at) => at !== index))}>×</button></span>)}
    {!draft && <Button variant="secondary" onClick={() => setDraft({ kind: "", zone: "" })}>{m.inAddDefect}</Button>}
    {draft && <div className="intake-defect-draft">
      <div role="radiogroup" aria-label={m.inDefectKind}>{defectKinds.map(kind => <Chip key={kind} type="radio" name={name + "-kind"} checked={draft.kind === kind} onChange={() => setDraft({ ...draft, kind })}>{m[defectKindLabel[kind]]}</Chip>)}</div>
      {draft.kind && <div role="radiogroup" aria-label={m.inDefectZone}>{defectZones.map(zone => <Chip key={zone} type="radio" name={name + "-zone"} checked={draft.zone === zone} onChange={() => setDraft({ ...draft, zone })}>{m[defectZoneLabel[zone]]}</Chip>)}</div>}
      {draft.kind && draft.zone && <div role="group" aria-label={m.inDefectSide}>{defectSides.map(side => <Button key={side} variant="secondary" onClick={() => add(side)}>{m[defectSideLabel[side]]}</Button>)}</div>}
      <Button variant="ghost" onClick={() => setDraft(null)}>{m.cancel}</Button>
    </div>}
  </fieldset>;
}

function Photos({ pair, n, photos, orderId, api, ensureSaved, onPhotos }: { pair: Pair; n: number; photos: IntakePhoto[]; orderId: string | null; api: IntakeRequest;
  ensureSaved: () => Promise<{ orderId: string; itemId: string } | null>; onPhotos: (photos: IntakePhoto[]) => void }) {
  const { locale, messages: m } = useLocalization();
  const [busy, setBusy] = useState<"file" | "camera" | null>(null), [problem, setProblem] = useState<string | null>(null), file = useRef<HTMLInputElement>(null);
  const reload = async (order: string) => onPhotos([...(await json<IntakeDraftView>(api("/api/intake", { action: "draft", orderId: order }))).photos]);
  async function upload(files: FileList | null) {
    if (!files?.length) return;
    // A pair is saved, and can take photos, once its type is chosen (owner report 14.12.2026: the generic "not found" was shown).
    if (!pair.type && !pair.assetId) { setProblem(m.inPhotoNeedsType); if (file.current) file.current.value = ""; return; }
    setBusy("file"); setProblem(null);
    try {
      const target = await ensureSaved();
      if (!target) throw Error(pair.type || pair.assetId ? "NOT_SAVED" : "NEEDS_TYPE");
      for (const item of Array.from(files)) {
        if (!item.size || item.size > PHOTO_MAX_BYTES) throw Error("INVALID_PHOTO");
        await api("/api/intake/photo", null, { file: item, headers: { "X-Order-Id": target.orderId, "X-Item-Id": target.itemId } });
      }
      await reload(target.orderId);
    } catch (caught) { setProblem(errorText(caught instanceof Error ? caught.message : "", m)); }
    finally { setBusy(null); if (file.current) file.current.value = ""; }
  }
  async function camera() {
    setBusy("camera"); setProblem(null);
    try {
      const target = await ensureSaved();
      if (!target) throw Error(pair.type || pair.assetId ? "NOT_SAVED" : "NEEDS_TYPE");
      await api("/api/intake/capture", { orderId: target.orderId, itemId: target.itemId, locale, label: fill(m.inCameraLabel, { n }) });
      await reload(target.orderId);
    } catch (caught) { const code = caught instanceof Error ? caught.message : ""; if (code !== "DEVICE_CANCELLED") setProblem(errorText(code, m)); }
    finally { setBusy(null); }
  }
  async function remove(photo: IntakePhoto) {
    if (!orderId) return;
    try { await api("/api/intake", { action: "discard-photo", orderId, photoId: photo.id }); await reload(orderId); } catch (caught) { setProblem(errorText(caught instanceof Error ? caught.message : "", m)); }
  }
  return <fieldset className="intake-chips intake-photos" disabled={!!busy}><legend>{m.inPhotos}</legend>
    <Button variant="secondary" onClick={() => void camera()} disabled={!pair.type && !pair.assetId}>{busy === "camera" ? m.ppCaptureWaiting : m.inCamera}</Button>
    <label className="button button-secondary intake-file"><input ref={file} type="file" multiple accept={PHOTO_ACCEPT} className="sr-only" data-testid={`intake-photo-file-${n}`}
      disabled={!pair.type && !pair.assetId} onChange={event => void upload(event.target.files)} />{busy === "file" ? m.qSaving : m.inFile}</label>
    <ul className="intake-thumbs">{photos.map(photo => <li key={photo.id}>{orderId && <Thumb api={api} orderId={orderId} photo={photo} alt={fill(m.inPhotoAlt, { n })} />}
      <button type="button" aria-label={m.inRemovePhoto} onClick={() => void remove(photo)}>×</button></li>)}</ul>
    <p className="field-help">{m.inPhotosHelp}</p>
    {problem && <p className="field-error" role="alert">{problem}</p>}
  </fieldset>;
}

function Thumb({ api, orderId, photo, alt }: { api: IntakeRequest; orderId: string; photo: IntakePhoto; alt: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController(); let made: string | null = null;
    api("/api/intake/thumb", { orderId, photoId: photo.id }, { signal: controller.signal }).then(response => response.blob()).then(blob => { made = URL.createObjectURL(blob); setUrl(made); }).catch(() => undefined);
    return () => { controller.abort(); if (made) URL.revokeObjectURL(made); };
  }, [api, orderId, photo.id]);
  return url ? <img src={url} alt={alt} width={72} height={72} /> : <span className="intake-thumb-empty" aria-hidden="true" />;
}

function AcceptedPanel({ result, messages: m, locale, onRetry, retrying, onNext }: { result: IntakeAcceptResult; messages: Dictionary; locale: "de" | "ru"; onRetry: () => void; retrying: boolean; onNext: () => void }) {
  const next = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { next.current?.focus(); }, []);
  const failed = result.photos === "failed" || result.document === "failed";
  return <div className="intake-accepted" role="status" data-testid="intake-accepted">
    <p><strong>{fill(m.inAccepted, { number: result.orderNumber })}</strong></p>
    <p>{result.assets.join(", ")} · {result.tags.join(", ")}</p>
    <p>{m.inTotal}: {m.inFrom} {formatCurrency(result.grossCents / 100, locale)} · {m.inReady} {formatDate(berlinInstant(result.due.date, result.due.minutes), locale, { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</p>
    {typeof result.document === "object" ? <p>{fill(m.inDocumentIssued, { number: result.document.number })}</p>
      : result.document === "not-ready" ? <p className="field-error">{m.inDocumentNotReady}</p> : result.document === "address-required" ? <p className="field-error">{m.inDocumentAddress}</p> : <p className="field-error">{m.inDocumentFailed}</p>}
    {result.photos === "failed" && <p className="field-error">{m.inPhotosFailed}</p>}
    <div className="intake-new-actions">
      <a className="button button-secondary" href={`/orders/${result.orderId}#pickup`}>{m.inOpenOrder}</a>
      {failed && <Button variant="secondary" disabled={retrying} onClick={onRetry}>{m.inRetry}</Button>}
      <button ref={next} type="button" className="button button-primary" onClick={onNext} data-testid="intake-next">{m.inNext}</button>
    </div>
  </div>;
}
