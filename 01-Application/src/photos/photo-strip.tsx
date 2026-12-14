"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Dialog } from "@/components/ui/controls";
import { useLocalization } from "@/localization/localization-provider";
import "./photo-strip.css";

/**
 * S11 / F65.2 (owner 14.12.2026): one way to show the photos of a pair everywhere — small thumbnails in a wrapping row,
 * shaped like the photo (never cropped to a square), and a gallery over the page that shows one photo whole.
 * Thumbnails load the small preview; the full picture is loaded only in the gallery. Nothing about storage changes here.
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
  /** A short mark under the thumbnail (before / after / damage / stage). */
  readonly label?: string;
  /** The full description: the thumbnail's name and the caption in the gallery. */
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
      : <button type="button" className="rs-photo-thumb" style={{ width: box.width, height: box.height }} aria-label={m.ppEnlarge + ": " + photo.title} onClick={onOpen}>
        {picture.url ? <img src={picture.url} alt={photo.alt ?? photo.title} onLoad={event => { const image = event.currentTarget; if (!photo.width) setNatural({ width: image.naturalWidth, height: image.naturalHeight }); }} />
          : <span className="rs-photo-wait" aria-hidden="true" />}
      </button>}
    {(photo.label || extra) && <figcaption>{photo.label && <span className="rs-photo-label">{photo.label}</span>}{extra}</figcaption>}
  </figure>;
}

function Slide({ photo, load }: { photo: StripPhoto; load: PhotoLoader }) {
  const { messages: m } = useLocalization();
  const [attempt, setAttempt] = useState(0);
  const picture = usePicture(load, photo, "full", attempt);
  if (picture.failed) return <p className="rs-gallery-missing" role="status">{m.ppFileUnavailable} <Button variant="ghost" onClick={() => setAttempt(n => n + 1)}>{m.retry}</Button></p>;
  return picture.url ? <img className="rs-gallery-image" src={picture.url} alt={photo.alt ?? photo.title} data-testid="photo-gallery-image" /> : <p className="rs-gallery-wait" role="status">{m.stateLoading}</p>;
}

/** The gallery over the page: the whole photo, arrows on screen and ← →, Esc and × close it, a counter, a swipe on touch. */
export function PhotoGallery({ photos, index, load, onIndex, onClose, actions }: { photos: readonly StripPhoto[]; index: number | null; load: PhotoLoader; onIndex: (index: number) => void; onClose: () => void; actions?: (photo: StripPhoto) => ReactNode }) {
  const { messages: m } = useLocalization();
  const open = index !== null && index >= 0 && index < photos.length;
  const current = open ? photos[index] : null;
  const go = useCallback((step: number) => { if (index === null) return; const next = index + step; if (next >= 0 && next < photos.length) onIndex(next); }, [index, photos.length, onIndex]);
  useEffect(() => {
    if (!open) return;
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
      if (event.key === "ArrowLeft") { event.preventDefault(); go(-1); } else if (event.key === "ArrowRight") { event.preventDefault(); go(1); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [open, go]);
  const touch = useRef<{ x: number; y: number } | null>(null);
  return <Dialog open={open} className="rs-gallery-dialog" title={current?.title ?? m.ppPhotos} closeLabel={m.close} onClose={onClose}>
    {current && index !== null && <div className="rs-gallery" data-testid="photo-gallery">
      <div className="rs-gallery-stage"
        onPointerDown={event => { if (event.pointerType === "touch") touch.current = { x: event.clientX, y: event.clientY }; }}
        onPointerUp={event => { const start = touch.current; touch.current = null; if (!start || event.pointerType !== "touch") return; const dx = event.clientX - start.x; if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(event.clientY - start.y)) go(dx < 0 ? 1 : -1); }}
        onPointerCancel={() => { touch.current = null; }}>
        <button type="button" className="rs-gallery-arrow" data-direction="previous" aria-label={m.phPrevious} disabled={index === 0} onClick={() => go(-1)}>‹</button>
        <Slide key={current.id} photo={current} load={load} />
        <button type="button" className="rs-gallery-arrow" data-direction="next" aria-label={m.phNext} disabled={index === photos.length - 1} onClick={() => go(1)}>›</button>
      </div>
      <p className="rs-gallery-meta"><span className="rs-gallery-counter" data-testid="photo-gallery-counter">{fill(m.phCounter, { n: index + 1, total: photos.length })}</span>{current.label && <span>{current.label}</span>}</p>
      {actions && <div className="pp-actions">{actions(current)}</div>}
    </div>}
  </Dialog>;
}

/** Thumbnails of the given photos in a wrapping row; a click opens the gallery on that photo. */
export function PhotoStrip({ photos, load, actions, extra, itemClassName, testId, onOpen }: {
  photos: readonly StripPhoto[]; load: PhotoLoader; actions?: (photo: StripPhoto) => ReactNode; extra?: (photo: StripPhoto) => ReactNode;
  itemClassName?: string; testId?: string;
  /** When several strips share one gallery (the stages of a passport), the owner opens it; otherwise the strip does. */
  onOpen?: (photo: StripPhoto) => void;
}) {
  const [index, setIndex] = useState<number | null>(null);
  return <>
    <div className="rs-photo-strip" data-testid={testId}>{photos.map((photo, n) =>
      <Thumb key={photo.id} photo={photo} load={load} className={itemClassName} extra={extra?.(photo)} onOpen={() => { if (onOpen) onOpen(photo); else setIndex(n); }} />)}</div>
    {!onOpen && <PhotoGallery photos={photos} index={index} load={load} onIndex={setIndex} onClose={() => setIndex(null)} actions={actions} />}
  </>;
}
