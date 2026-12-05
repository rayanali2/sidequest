"use client";

import { useEffect } from "react";

type Lock = { release(): Promise<void> };
type WakeLockApi = { request(type: "screen"): Promise<Lock> };

// A 2 second, 64 px, almost black H.264 clip (about 1.7 KB). A video that keeps playing keeps the screen on.
const clip = "data:video/mp4;base64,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";

/**
 * Fallback for pages without the Wake Lock API (plain http on the LAN): a muted, inline, looping video, 1 px and
 * almost invisible. Browsers do not autolock while video plays. Returns a stop function that removes it.
 */
function keepAwakeWithVideo(): () => void {
  const video = document.createElement("video");
  video.src = clip;
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  video.setAttribute("playsinline", "");
  video.setAttribute("muted", "");
  video.setAttribute("aria-hidden", "true");
  video.tabIndex = -1;
  video.style.cssText = "position:fixed;left:0;bottom:0;width:1px;height:1px;opacity:0.02;pointer-events:none;";
  document.body.appendChild(video);
  const start = () => { void video.play().catch(() => undefined); };
  start();
  // iOS may refuse a play() that no tap has led to; the next touch starts it. A returning tab restarts it too.
  const events = ["touchstart", "click", "visibilitychange"] as const;
  const retry = () => { if (video.paused && document.visibilityState === "visible") start(); };
  for (const type of events) document.addEventListener(type, retry, { passive: true });
  return () => {
    for (const type of events) document.removeEventListener(type, retry);
    video.pause();
    video.removeAttribute("src");
    video.load();
    video.remove();
  };
}

/**
 * Keeps a phone's screen on while it waits for a PIN or a Scout's link. The Screen Wake Lock API is only offered in a
 * secure context (https) and on iOS 16.4 and later, so on a plain-http LAN address `navigator.wakeLock` is missing:
 * then a hidden looping video keeps the screen on instead (and if even that fails, the page refetches its state when the tab returns).
 * The lock is dropped whenever the tab is hidden, so it is taken again on return.
 */
export function useKeepAwake(active = true) {
  useEffect(() => {
    if (!active) return;
    const api = (navigator as Navigator & { wakeLock?: WakeLockApi }).wakeLock;
    if (!api) return keepAwakeWithVideo();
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
