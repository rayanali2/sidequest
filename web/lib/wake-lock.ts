"use client";

import { useEffect } from "react";

type Lock = { release(): Promise<void> };
type WakeLockApi = { request(type: "screen"): Promise<Lock> };

/**
 * Keeps a phone's screen on while it waits for a PIN or a Scout's link. The Screen Wake Lock API is only offered in a
 * secure context (https) and on iOS 16.4 and later, so on a plain-http LAN address `navigator.wakeLock` is missing:
 * then this does nothing and the page copes with a locked screen instead (it refetches its state when the tab returns).
 * The lock is dropped whenever the tab is hidden, so it is taken again on return.
 */
export function useKeepAwake(active = true) {
  useEffect(() => {
    if (!active) return;
    const api = (navigator as Navigator & { wakeLock?: WakeLockApi }).wakeLock;
    if (!api) return;
    let lock: Lock | null = null;
    let stopped = false;
    const take = async () => {
      if (stopped || lock || document.visibilityState !== "visible") return;
      try {
        const next = await api.request("screen");
        if (stopped) return void next.release().catch(() => undefined);
        lock = next;
        (next as unknown as EventTarget).addEventListener?.("release", () => { if (lock === next) lock = null; });
      } catch { /* battery saver or a refused request: the page works without it */ }
    };
    const onVisible = () => { if (document.visibilityState === "visible") void take(); };
    void take();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release().catch(() => undefined);
      lock = null;
    };
  }, [active]);
}

/**
 * Calls back when a phone comes back to life: the tab becomes visible again, or the network returns.
 * iOS Safari freezes a backgrounded tab and its streams without closing them, so the page cannot wait for an error.
 */
export function onWake(callback: () => void): () => void {
  const visible = () => { if (document.visibilityState === "visible") callback(); };
  document.addEventListener("visibilitychange", visible);
  window.addEventListener("online", callback);
  window.addEventListener("pageshow", visible);
  return () => {
    document.removeEventListener("visibilitychange", visible);
    window.removeEventListener("online", callback);
    window.removeEventListener("pageshow", visible);
  };
}
