"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";

/** Paint behind the selected button so keyboard focus and its label update immediately. */
export function ChoiceMarker({ value, children, label }: {
  value: string;
  children: ReactNode;
  label: string;
}) {
  const groupRef = useRef<HTMLDivElement>(null);
  const markerRef = useRef<HTMLSpanElement>(null);
  const previousBounds = useRef("");

  useLayoutEffect(() => {
    const group = groupRef.current;
    const marker = markerRef.current;
    if (!group || !marker) return;

    function placeMarker() {
      const button = group?.querySelector<HTMLElement>('button[aria-pressed="true"]');
      if (!button || !marker) return;
      const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = button;
      // Compare measured numbers. WebKit can serialize the same CSS transform differently.
      const bounds = [offsetLeft, offsetTop, offsetWidth, offsetHeight].join(",");
      if (bounds === previousBounds.current) return;
      marker.dataset.travel = String(previousBounds.current !== "");
      previousBounds.current = bounds;
      marker.style.width = offsetWidth + "px";
      marker.style.height = offsetHeight + "px";
      marker.style.transform = "translate(" + offsetLeft + "px, " + offsetTop + "px)";
    }

    placeMarker();
    const observer = new ResizeObserver(placeMarker);
    observer.observe(group);
    group.querySelectorAll("button").forEach(button => observer.observe(button));
    return () => observer.disconnect();
  }, [value]);

  return <div ref={groupRef} className="atelier-marker-group" role="group" aria-label={label}>
    <span className="atelier-marker-window" aria-hidden="true"><span ref={markerRef} className="atelier-marker" /></span>
    {children}
  </div>;
}
