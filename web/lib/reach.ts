"use client";

import { useEffect, useState } from "react";
import { parsePublicOrigin } from "@/lib/public-origin";

const loopback = ["localhost", "127.0.0.1", "[::1]"];

let asked: Promise<string> | null = null;

/** The public origin the server was given, asked once per page load. Empty when there is none. */
function publicOrigin(): Promise<string> {
  asked ??= fetch("/api/mode", { cache: "no-store" })
    .then((response) => response.json())
    .then((body: { publicOrigin?: unknown }) => parsePublicOrigin(body.publicOrigin))
    .catch(() => {
      asked = null;
      return "";
    });
  return asked;
}

/**
 * Whether a phone could open a link to this app, and where it should point.
 * A page on a LAN or hosted address is reachable as it is. A page on localhost is reachable only when the
 * server names a public origin, and then the codes on screen carry that origin: the laptop's own pages still load from itself.
 */
export function useReach(): { reachable: boolean; origin: string; settled: boolean } {
  const [onLan, setOnLan] = useState(false);
  const [origin, setOrigin] = useState("");
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    setOnLan(!loopback.includes(window.location.hostname));
    let live = true;
    void publicOrigin().then((value) => { if (live) { setOrigin(value); setSettled(true); } });
    return () => { live = false; };
  }, []);
  return { reachable: onLan || Boolean(origin), origin, settled };
}
