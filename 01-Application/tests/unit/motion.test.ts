import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cancelMotion, playMotion } from "../../src/motion/animate";

class MotionPreference extends EventTarget {
  matches = false;
}
function animation() {
  let finish!: () => void;
  let reject!: (reason: Error) => void;
  const finished = new Promise<void>((resolve, fail) => { finish = resolve; reject = fail; });
  return { finished, finish, cancel: vi.fn(() => reject(new Error("Cancelled"))) };
}
function target(hidden = false) {
  const first = animation(), second = animation();
  const animate = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
  const element = { isConnected: true, animate, getAttribute: (name: string) => name === "aria-hidden" && hidden ? "true" : null };
  // A narrow DOM test double; no jsdom or new runtime dependency is needed.
  return { element: element as unknown as HTMLElement, animate, first, second };
}
let preference: MotionPreference;
let browser: EventTarget;
let documentState: EventTarget & { visibilityState: string };
beforeEach(() => {
  preference = new MotionPreference();
  browser = Object.assign(new EventTarget(), { matchMedia: () => preference });
  documentState = Object.assign(new EventTarget(), { visibilityState: "visible" });
  vi.stubGlobal("window", browser);
  vi.stubGlobal("document", documentState);
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: (name: string) => name.endsWith("duration") ? "200ms" : name.endsWith("distance") ? "6px" : "ease-out" }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("operational motion lifetime", () => {
  it("replaces interrupted motion without waiting for its completion", async () => {
    const { element, animate, first, second } = target();
    playMotion(element, "panel");
    const stop = playMotion(element, "panel");
    expect(first.cancel).toHaveBeenCalledOnce();
    expect(animate).toHaveBeenCalledTimes(2);
    await Promise.resolve();
    cancelMotion(element);
    expect(second.cancel).toHaveBeenCalledOnce();
    stop();
    expect(second.cancel).toHaveBeenCalledOnce();
  });
  it("stays static under reduced motion and cancels immediately when that preference changes", () => {
    const staticTarget = target(); preference.matches = true;
    playMotion(staticTarget.element, "workspace");
    expect(staticTarget.animate).not.toHaveBeenCalled();
    preference.matches = false;
    const moving = target(); playMotion(moving.element, "workspace");
    preference.matches = true; preference.dispatchEvent(new Event("change"));
    expect(moving.first.cancel).toHaveBeenCalledOnce();
  });
  it("cancels on pagehide and releases completion resources without retaining a previous frame", async () => {
    const moving = target(); const stop = playMotion(moving.element, "panel");
    browser.dispatchEvent(new Event("pagehide"));
    expect(moving.first.cancel).toHaveBeenCalledOnce();
    stop(); expect(moving.first.cancel).toHaveBeenCalledOnce();
    const completed = target(); playMotion(completed.element, "workspace");
    completed.first.finish(); await Promise.resolve();
    cancelMotion(completed.element);
    expect(completed.first.cancel).not.toHaveBeenCalled();
  });
  it("does not animate hidden documents or disconnected elements", () => {
    const hidden = target(); documentState.visibilityState = "hidden";
    playMotion(hidden.element, "panel"); expect(hidden.animate).not.toHaveBeenCalled();
    documentState.visibilityState = "visible";
    const disconnected = target(); Object.assign(disconnected.element, { isConnected: false });
    playMotion(disconnected.element, "workspace"); expect(disconnected.animate).not.toHaveBeenCalled();
  });
  it("never scales readable confirmation text and falls back safely if the browser animation API fails", () => {
    const text = target(); playMotion(text.element, "confirmation"); expect(text.animate).not.toHaveBeenCalled();
    const line = target(true); const stop = playMotion(line.element, "confirmation");
    expect(line.animate).toHaveBeenCalledOnce(); stop();
    const unsupported = target(); unsupported.animate.mockImplementation(() => { throw new Error("Unsupported"); });
    expect(() => playMotion(unsupported.element, "panel")).not.toThrow();
  });
});
