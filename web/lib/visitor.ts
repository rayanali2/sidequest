"use client";

import { useCallback, useEffect, useState } from "react";
import type { Ways } from "@/components/sign-in";

export type Me = { id: number; display_name: string; photo_url: string | null };
export type Session = { me: Me | null; ways: Ways };

/** Who is signed in on this browser, from this site's own /api/session. `undefined` while loading. */
export function useSession() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/session", { cache: "no-store" });
      setSession(response.ok ? ((await response.json()) as Session) : null);
    } catch {
      setSession(null);
    }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  const signOut = useCallback(async () => {
    await fetch("/api/session", { method: "DELETE" }).catch(() => undefined);
    await refresh();
  }, [refresh]);
  return { session, refresh, signOut };
}

/** One call to the visitor's own API on this site (/api/me/...). `data` is null on any failure. */
export async function mine<T>(path: string, method: "GET" | "POST" | "PATCH" | "DELETE" = "GET", body?: unknown): Promise<{ status: number; data: T | null; message: string }> {
  try {
    const response = await fetch(`/api/me/${path}`, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
    const parsed = response.status === 204 ? null : ((await response.json().catch(() => null)) as (T & { error?: { message?: string; fields?: Record<string, string[]> } }) | null);
    if (response.ok) return { status: response.status, data: (parsed ?? ({} as T)) as T, message: "" };
    const fields = Object.values(parsed?.error?.fields ?? {})[0]?.[0];
    return { status: response.status, data: null, message: fields || parsed?.error?.message || "Didn’t go through. Try again." };
  } catch {
    return { status: 0, data: null, message: "Didn’t go through. Check your connection." };
  }
}

export type Friendship = {
  id: number;
  status: "PENDING" | "CONFIRMED" | "REMOVED";
  friend: Me;
  i_confirmed: boolean;
  they_confirmed: boolean;
  awaiting_my_confirmation: boolean;
  they_allow_routing: boolean;
  i_allow_routing: boolean;
};
export type Consent = { requester: Me; routing_allowed: boolean; mention_allowed: boolean };
