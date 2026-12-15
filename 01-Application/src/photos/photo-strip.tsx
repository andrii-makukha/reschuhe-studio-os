"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button, Dialog } from "@/components/ui/controls";
import { useLocalization } from "@/localization/localization-provider";
import { motionTiming } from "@/motion/motion-timing";
import "./photo-strip.css";

/**
 * S11 / F65.2 (owner 14.12.2026): one way to show the photos of a pair everywhere — small thumbnails in a wrapping row,
 * shaped like the photo (never cropped to a square), and a gallery over the page that shows one photo whole.
 * Thumbnails load the small preview; the full picture is loaded only in the gallery. Nothing about storage changes here.
 * S11 / F65.3 (owner 15.12.2026): nothing jumps. The gallery is one still frame — only the picture changes, the neighbours
 * are loaded ahead; thumbnails that leave fade out, new ones fade in. All motion comes from the theme's tokens and stops
 * with macOS "Reduce motion". Pictures live only in memory of the open screen and go with it (no exit waits on access loss).
 */
// The long side of a thumbnail. On the studio's MacBook Pro 16" (1728 × 1117 points) 1 cm is about 50 CSS px, so the
// owner's "about 2 cm" is 100 px (the first guess, 76 px, measured 1.5 cm).
export const PHOTO_THUMB_LONG_SIDE = 100;
const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ""));

export interface StripPhoto {
  readonly id: string;
  /** Pixel size of the photo when known; otherwise the thumbnail takes the shape of the loaded preview. */
  readonly width?: number;
  readonly height?: number;
  /** The full description (stage, angle, caption, author, date): the hover tip of the thumbnail and the one caption of the gallery. */
  readonly title: string;
  /** The picture's own description when it differs from the title (the passport keeps the caption). */
  readonly alt?: string;
}
export type PhotoVariant = "thumb" | "full";
export type PhotoLoader = (photo: StripPhoto, variant: PhotoVariant, signal: AbortSignal) => Promise<Blob>;

export function thumbSize(width: number, height: number, long = PHOTO_THUMB_LONG_SIDE) {
  if (!(width > 0 && height > 0)) return { width: long, height: long };
  return width >= height ? { width: long, height: Math.max(1, Math.round(long * height / width)) }
    : { width: Math.max(1, Math.round(long * width / height)), height: long };
}
export function orientation(width?: number, height?: number) {
  if (!width || !height) return "unknown";
  return width === height ? "square" : width > height ? "landscape" : "portrait";
}

/**
 * F65.3: a picture is fetched once while the screen is open — a filter or the gallery does not fetch it again.
 * Only the bytes are kept (no URL, nothing in the browser cache); they go when the screen that owns the loader closes.
 */
export function useCachedLoader(load: PhotoLoader): PhotoLoader {
  const store = useRef<{ load: PhotoLoader; map: Map<string, Promise<Blob>> } | null>(null);
  useEffect(() => () => { store.current?.map.clear(); store.current = null; }, []);
  return useCallback<PhotoLoader>((photo, variant, signal) => {
    if (store.current?.load !== load) store.current = { load, map: new Map() };
    const cache = store.current.map, key = photo.id + ":" + variant;
    let entry = cache.get(key);
    if (!entry) {
      // The shared request is not tied to one caller's signal; a caller that goes away simply stops waiting.
      entry = load(photo, variant, new AbortController().signal);
      cache.set(key, entry); entry.catch(() => { if (cache.get(key) === entry) cache.delete(key); });
    }
    const shared = entry;
    return new Promise<Blob>((resolve, reject) => {
      if (signal.aborted) { reject(Error("ABORTED")); return; }
      signal.addEventListener("abort", () => reject(Error("ABORTED")), { once: true });
      shared.then(resolve, reject);
    });
  }, [load]);
}

/** A private picture: fetched with the session, shown through a short-lived object URL, never cached by the browser. */
function usePicture(load: PhotoLoader, photo: StripPhoto, variant: PhotoVariant, attempt: number) {
  const [state, setState] = useState<{ key: string; url: string | null; failed: boolean }>({ key: "", url: null, failed: false });
  const key = photo.id + ":" + variant + ":" + attempt;
  useEffect(() => {
    const controller = new AbortController(); let made = "";
    load(photo, variant, controller.signal).then(blob => {
      if (controller.signal.aborted) return;
      made = URL.createObjectURL(blob); setState({ key, url: made, failed: false });
    }).catch(() => { if (!controller.signal.aborted) setState({ key, url: null, failed: true }); });
    return () => { controller.abort(); if (made) URL.revokeObjectURL(made); };
    // The photo object may be rebuilt on every render of the parent; its id names the picture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, key]);
  return state.key === key ? state : { key, url: null, failed: false };
}

function Thumb({ photo, load, onOpen, extra, className }: { photo: StripPhoto; load: PhotoLoader; onOpen: () => void; extra?: ReactNode; className?: string }) {
  const { messages: m } = useLocalization();
  const [attempt, setAttempt] = useState(0), [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const picture = usePicture(load, photo, "thumb", attempt);
  const width = photo.width ?? natural?.width, height = photo.height ?? natural?.height;
  const box = thumbSize(width ?? 0, height ?? 0);
  return <figure className={"rs-photo" + (className ? " " + className : "")} data-photo={photo.id} data-orientation={orientation(width, height)}>
    {picture.failed
      ? <span className="rs-photo-missing" role="status" style={{ width: box.width, height: box.height }}>{m.ppFileUnavailable}<Button variant="ghost" onClick={() => setAttempt(n => n + 1)}>{m.retry}</Button></span>
      : <button type="button" className="rs-photo-thumb" style={{ width: box.width, height: box.height }} aria-label={m.ppEnlarge + ": " + photo.title} title={photo.title} onClick={onOpen}>
        {picture.url ? <img src={picture.url} alt={photo.alt ?? photo.title} onLoad={event => { const image = event.currentTarget; if (!photo.width) setNatural({ width: image.naturalWidth, height: image.naturalHeight }); }} />
          : <span className="rs-photo-wait" aria-hidden="true" />}
      </button>}
    {extra && <figcaption>{extra}</figcaption>}
  </figure>;
}

/** Where a picture of this size sits inside the frame when it is fitted whole (object-fit: contain). */
function fitted(frame: DOMRect, width: number, height: number) {
  if (!(width > 0 && height > 0)) return frame;
  const scale = Math.min(frame.width / width, frame.height / height), w = width * scale, h = height * scale;
  return new DOMRect(frame.left + (frame.width - w) / 2, frame.top + (frame.height - h) / 2, w, h);
}
/** The thumbnail the gallery grows from and returns to, when it is on screen. */
function thumbRect(id: string) {
  for (const node of document.querySelectorAll<HTMLElement>(`[data-photo="${CSS.escape(id)}"] .rs-photo-thumb`)) {
    if (node.closest("dialog")) continue;
    const rect = node.getBoundingClientRect();
    if (rect.width && rect.bottom > 0 && rect.top < innerHeight) return rect;
  }
  return null;
}
const between = (from: DOMRect, to: DOMRect) => `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`;

/** The gallery over the page: the whole photo, arrows on screen and ← →, Esc and × close it, a counter, a swipe on touch. */
export function PhotoGallery({ photos, index, load, onIndex, onClose, actions }: { photos: readonly StripPhoto[]; index: number | null; load: PhotoLoader; onIndex: (index: number) => void; onClose: () => void; actions?: (photo: StripPhoto) => ReactNode }) {
  const { messages: m } = useLocalization();
  const wanted = index !== null && index >= 0 && index < photos.length;
  // While the gallery closes it still shows the last photo; on unmount (access lost) everything goes at once.
  const [closing, setClosing] = useState<number | null>(null);
  const shownIndex = wanted ? index : closing;
  const open = shownIndex !== null && shownIndex < photos.length;
  const current = open ? photos[shownIndex] : null;
  const go = useCallback((step: number) => { if (index === null || closing !== null) return; const next = index + step; if (next >= 0 && next < photos.length) onIndex(next); }, [index, closing, photos.length, onIndex]);

  // Pictures of the open gallery: the current one and both neighbours are loaded ahead, so turning never shows an empty frame.
  const [urls, setUrls] = useState<Record<string, string | "failed">>({});
  const made = useRef(new Map<string, string>()), [attempt, setAttempt] = useState(0);
  const step = useRef(0), entered = useRef(false), exits = useRef<Animation[]>([]);
  useEffect(() => {
    if (!open || shownIndex === null) return;
    const controller = new AbortController();
    for (const n of [shownIndex, shownIndex + 1, shownIndex - 1]) {
      const photo = photos[n]; if (!photo || made.current.has(photo.id)) continue;
      load(photo, "full", controller.signal).then(blob => {
        if (controller.signal.aborted || made.current.has(photo.id)) return;
        const url = URL.createObjectURL(blob); made.current.set(photo.id, url); setUrls(all => ({ ...all, [photo.id]: url }));
      }).catch(() => { if (!controller.signal.aborted && n === shownIndex) setUrls(all => ({ ...all, [photo.id]: "failed" })); });
    }
    return () => controller.abort();
  }, [open, shownIndex, photos, load, attempt]);

  // The picture in the frame changes only when the next one is ready; until then the previous one stays.
  const [shown, setShown] = useState<{ id: string; url: string; step: number } | null>(null);
  const target = current ? urls[current.id] : undefined;
  useEffect(() => {
    if (!current || !target || target === "failed" || shown?.id === current.id) return;
    setShown({ id: current.id, url: target, step: step.current });
  }, [current, target, shown?.id]);
  const showing = shown && photos.find(photo => photo.id === shown.id);
  // When the gallery closes (or the screen goes), its pictures go with it.
  useEffect(() => {
    if (!open) return;
    const urlsMade = made.current;
    return () => { for (const url of urlsMade.values()) URL.revokeObjectURL(url); urlsMade.clear(); setUrls({}); setShown(null); entered.current = false; };
  }, [open]);

  const frame = useRef<HTMLDivElement>(null), image = useRef<HTMLImageElement>(null);
  const dialogOf = () => frame.current?.closest("dialog") ?? null;
  // Opening: the backdrop fades in (CSS), the frame settles, the picture grows out of its thumbnail. Turning: a short shift
  // in the direction of travel. Only the picture moves; the frame, heading, arrows, counter and buttons stay where they are.
  useLayoutEffect(() => {
    const img = image.current, box = frame.current; if (!img || !box || !shown || !showing) return;
    const finalRect = fitted(box.getBoundingClientRect(), showing.width ?? img.naturalWidth, showing.height ?? img.naturalHeight);
    if (!entered.current) {
      entered.current = true;
      const timing = motionTiming(img, "slow", "enter"), from = thumbRect(shown.id);
      if (timing && from) { img.style.transformOrigin = "0 0"; const run = img.animate([{ transform: between(from, finalRect) }, { transform: "none" }], timing); return () => run.cancel(); }
      return;
    }
    const timing = motionTiming(img, "normal", "enter"); if (!timing || !shown.step) return;
    img.style.transformOrigin = "50% 50%";
    const run = img.animate([{ transform: `translateX(${shown.step * 24}px)`, opacity: .4 }, { transform: "none", opacity: 1 }], timing);
    return () => run.cancel();
  }, [shown, showing]);
  useLayoutEffect(() => {
    if (!open) return;
    const dialog = dialogOf(), timing = motionTiming(dialog, "fast", "enter"); if (!dialog || !timing || closing !== null) return;
    const run = dialog.animate([{ opacity: 0, transform: "scale(.985)" }, { opacity: 1, transform: "none" }], timing);
    return () => run.cancel();
    // Only when the gallery opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Closing: the reverse — the picture returns to its thumbnail while the frame and backdrop fade; then the dialog closes.
  const requestClose = useCallback(() => {
    if (closing !== null || index === null) return;
    const dialog = dialogOf(), img = image.current, timing = motionTiming(dialog, "normal", "exit");
    if (!dialog || !timing) { onClose(); return; }
    setClosing(index); onClose();
    dialog.dataset.closing = "true";
    const runs: Animation[] = [dialog.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(.985)" }], { ...timing, fill: "forwards" })];
    const to = shown && thumbRect(shown.id);
    if (img && to && frame.current) {
      const rect = fitted(frame.current.getBoundingClientRect(), img.naturalWidth, img.naturalHeight);
      img.style.transformOrigin = "0 0"; runs.push(img.animate([{ transform: "none" }, { transform: between(to, rect) }], { ...timing, fill: "forwards" }));
    }
    exits.current = runs;
    // The animations are removed only after the dialog has closed, so the full frame never flashes back for a frame.
    const finish = () => setClosing(null);
    void Promise.all(runs.map(run => run.finished)).then(finish, finish);
  }, [closing, index, onClose, shown]);
  useEffect(() => {
    if (open) return;
    for (const run of exits.current) run.cancel(); exits.current = [];
    const dialog = dialogOf() ?? document.querySelector<HTMLElement>("dialog.rs-gallery-dialog[data-closing]"); if (dialog) delete dialog.dataset.closing;
  }, [open]);

  useEffect(() => {
    if (!wanted) return;
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey) return;
      const target = event.target;
      if (target instanceof Element && target.closest("input, textarea, select, [contenteditable='true']")) return;
      if (event.key === "ArrowLeft") { event.preventDefault(); step.current = -1; go(-1); } else if (event.key === "ArrowRight") { event.preventDefault(); step.current = 1; go(1); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [wanted, go]);
  const turn = (by: number) => { step.current = by; go(by); };
  const touch = useRef<{ x: number; y: number } | null>(null);
  const failed = current ? urls[current.id] === "failed" : false;
  const waiting = !failed && current && shown?.id !== current.id;
  return <Dialog open={open} motion={false} className="rs-gallery-dialog" title={current?.title ?? m.ppPhotos} closeLabel={m.close} onClose={requestClose}>
    {current && shownIndex !== null && <div className="rs-gallery" data-testid="photo-gallery">
      <div className="rs-gallery-stage" aria-busy={waiting ? true : undefined}
        onPointerDown={event => { if (event.pointerType === "touch") touch.current = { x: event.clientX, y: event.clientY }; }}
        onPointerUp={event => { const start = touch.current; touch.current = null; if (!start || event.pointerType !== "touch") return; const dx = event.clientX - start.x; if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(event.clientY - start.y)) turn(dx < 0 ? 1 : -1); }}
        onPointerCancel={() => { touch.current = null; }}>
        <div className="rs-gallery-frame" ref={frame}>
          {failed
            ? <p className="rs-gallery-missing" role="status">{m.ppFileUnavailable} <Button variant="ghost" onClick={() => { setUrls(all => { const next = { ...all }; delete next[current.id]; return next; }); setAttempt(n => n + 1); }}>{m.retry}</Button></p>
            : shown && showing ? <img ref={image} className="rs-gallery-image" src={shown.url} alt={showing.alt ?? showing.title} data-testid="photo-gallery-image" data-photo={shown.id}
              width={showing.width} height={showing.height} />
              : null}
          {waiting && <span className="rs-gallery-wait" role="status"><span className="sr-only">{m.stateLoading}</span></span>}
        </div>
        <button type="button" className="rs-gallery-arrow" data-direction="previous" aria-label={m.phPrevious} disabled={shownIndex === 0} onClick={() => turn(-1)}>‹</button>
        <button type="button" className="rs-gallery-arrow" data-direction="next" aria-label={m.phNext} disabled={shownIndex === photos.length - 1} onClick={() => turn(1)}>›</button>
      </div>
      <p className="rs-gallery-meta"><span className="rs-gallery-counter" data-testid="photo-gallery-counter">{fill(m.phCounter, { n: shownIndex + 1, total: photos.length })}</span></p>
      {actions && <div className="pp-actions">{actions(current)}</div>}
    </div>}
  </Dialog>;
}

/**
 * Thumbnails of the given photos in a wrapping row; a click opens the gallery on that photo.
 * F65.3: when the set changes (a filter, earlier versions), thumbnails that stay glide to their new place, new ones fade in,
 * and the ones that leave fade out where they were (a copy that is not part of the page: hidden from assistive technology).
 */
export function PhotoStrip({ photos, load, actions, extra, itemClassName, testId, onOpen, appear = false }: {
  photos: readonly StripPhoto[]; load: PhotoLoader; actions?: (photo: StripPhoto) => ReactNode; extra?: (photo: StripPhoto) => ReactNode;
  itemClassName?: string; testId?: string;
  /** When several strips share one gallery (the stages of a passport), the owner opens it; otherwise the strip does. */
  onOpen?: (photo: StripPhoto) => void;
  /** The strip appears because the set changed (not with the screen): its thumbnails fade in. */
  appear?: boolean;
}) {
  const [index, setIndex] = useState<number | null>(null);
  const cached = useCachedLoader(load);
  const root = useRef<HTMLDivElement>(null), ghosts = useRef<HTMLDivElement>(null);
  const last = useRef<Map<string, { x: number; y: number; node: HTMLElement }> | null>(null);
  useLayoutEffect(() => {
    const strip = root.current; if (!strip) return;
    const base = strip.getBoundingClientRect();
    const items = [...strip.querySelectorAll<HTMLElement>(":scope > .rs-photo")];
    const now = new Map(items.map(node => { const r = node.getBoundingClientRect(); return [node.dataset.photo ?? "", { x: r.left - base.left, y: r.top - base.top, node }]; }));
    const before = last.current; last.current = now;
    if (!before && !appear) return;
    // Only a change of the set moves anything; a reflow of the same photos (a scrollbar, a wider window) does not animate.
    if (before && before.size === now.size && [...now.keys()].every(id => before.has(id))) return;
    const enter = motionTiming(strip, "normal", "enter"), leave = motionTiming(strip, "fast", "exit");
    if (!enter) return;
    for (const [id, item] of now) {
      const old = before?.get(id);
      if (!old) item.node.animate([{ opacity: 0, transform: "scale(.9)" }, { opacity: 1, transform: "none" }], enter);
      else if (Math.abs(old.x - item.x) + Math.abs(old.y - item.y) > .5) item.node.animate([{ transform: `translate(${old.x - item.x}px, ${old.y - item.y}px)` }, { transform: "none" }], enter);
    }
    if (!before || !leave || !ghosts.current) return;
    for (const [id, item] of before) {
      if (now.has(id)) continue;
      const ghost = item.node; ghost.setAttribute("aria-hidden", "true"); ghost.setAttribute("inert", "");
      Object.assign(ghost.style, { position: "absolute", left: item.x + "px", top: item.y + "px", margin: "0", pointerEvents: "none" });
      ghosts.current.append(ghost);
      const run = ghost.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(.9)" }], { ...leave, fill: "forwards" });
      void run.finished.then(() => ghost.remove(), () => ghost.remove());
    }
  });
  useEffect(() => { const layer = ghosts.current; return () => layer?.replaceChildren(); }, []);
  return <>
    <div className="rs-photo-strip" ref={root} data-testid={testId}>{photos.map((photo, n) =>
      <Thumb key={photo.id} photo={photo} load={cached} className={itemClassName} extra={extra?.(photo)} onOpen={() => { if (onOpen) onOpen(photo); else setIndex(n); }} />)}
      <div className="rs-photo-ghosts" ref={ghosts} aria-hidden="true" />
    </div>
    {!onOpen && <PhotoGallery photos={photos} index={index} load={cached} onIndex={setIndex} onClose={() => setIndex(null)} actions={actions} />}
  </>;
}
