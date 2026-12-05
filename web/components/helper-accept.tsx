"use client";

import { useEffect, useRef, useState } from "react";
import { celebrateYes, type CheckInStatus as CheckIn, InviteCard, type InviteStatus as Status, PinStep } from "@/components/invite-card";
import type { DemoMode } from "@/lib/quest";
import { useHydrated } from "@/lib/hydrated";
import { useKeepAwake } from "@/lib/wake-lock";

/** A reload must not lose a yes that already went through, so the phone remembers it for this invite. */
function memoryKey(token: string) {
  return `oneaway-helper-${token.slice(-24)}`;
}

/** This phone has sent a yes for the invite (the answer may not have come back): a second "already taken" is then its own. */
function tapped(token: string) {
  try { return window.localStorage.getItem(memoryKey(token)) === "tapped"; } catch { return false; }
}

function remembered(token: string): { mode: DemoMode; done: boolean } | null {
  try {
    const value = window.localStorage.getItem(memoryKey(token));
    if (value === "human" || value === "simulated") return { mode: value, done: false };
    if (value === "done") return { mode: "human", done: true };
  } catch { /* private window: the page still works without a memory */ }
  return null;
}

function remember(token: string, value: DemoMode | "done" | "tapped") {
  try { window.localStorage.setItem(memoryKey(token), value); } catch { /* optional */ }
}

export function HelperAccept({ token, ask, requester, scout, where, share }: {
  token?: string;
  ask: string;
  requester: string;
  scout: string;
  where: string;
  share: string;
}) {
  const [status, setStatus] = useState<Status>("ready");
  const [mode, setMode] = useState<DemoMode>("simulated");
  const [checkIn, setCheckIn] = useState<CheckIn>("idle");
  const [pin, setPin] = useState("");
  // A fast double tap lands before React has drawn the disabled button, so the guard is a ref.
  const sending = useRef(false);
  const ready = useHydrated();
  useKeepAwake(status === "accepted" && checkIn !== "done");

  // Tell the agent a person has the page open, so a simulated run gives them a moment longer before a stand-in answers.
  useEffect(() => {
    if (!token) return;
    void fetch("/api/invite/" + encodeURIComponent(token) + "/open", { method: "POST", keepalive: true }).catch(() => undefined);
  }, [token]);

  useEffect(() => {
    if (!token) return;
    const saved = remembered(token);
    if (!saved) return;
    setStatus("accepted");
    setMode(saved.mode);
    if (saved.done) setCheckIn("done");
  }, [token]);

  async function accept() {
    if (!token) {
      setStatus("accepted");
      celebrateYes();
      return;
    }
    if (sending.current) return;
    sending.current = true;
    setStatus("pending");
    // Written before the request: if the answer is lost (Wi-Fi drops, the tab is backgrounded) the retry knows this phone said yes first.
    const earlier = tapped(token) || Boolean(remembered(token));
    if (!earlier) remember(token, "tapped");
    try {
      const response = await fetch("/api/invite/" + encodeURIComponent(token), { method: "POST" });
      const body: { mode?: unknown } | null = response.status === 410 ? null : await response.json().catch(() => null);
      if (response.ok || (response.status === 409 && earlier)) {
        const picked: DemoMode = body?.mode === "human" ? "human" : "simulated";
        setMode(picked);
        remember(token, picked);
        setStatus("accepted");
        celebrateYes();
      } else {
        const gone = [409, 410].includes(response.status);
        // Someone else's yes (or an expired link) is final, so a later tap on this phone must not pass as its own.
        if (gone && !earlier) try { window.localStorage.removeItem(memoryKey(token)); } catch { /* optional */ }
        setStatus(gone ? "closed" : "error");
      }
    } catch {
      setStatus("error");
    } finally {
      sending.current = false;
    }
  }

  async function sendPin() {
    if (!token || !/^\d{6}$/.test(pin) || sending.current) return;
    sending.current = true;
    setCheckIn("pending");
    try {
      const response = await fetch("/api/invite/" + encodeURIComponent(token) + "/checkin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      });
      if (response.ok) {
        remember(token, "done");
        setCheckIn("done");
      } else {
        setCheckIn(response.status === 401 ? "wrong" : "error");
      }
    } catch {
      setCheckIn("error");
    } finally {
      sending.current = false;
    }
  }

  const notes: Record<Status, string> = {
    ready: "",
    pending: "",
    accepted: "",
    closed: "Already taken or expired.",
    error: "Didn’t go through. Tap again.",
  };
  const needsPin = status === "accepted" && mode === "human" && Boolean(token);

  return (
    <InviteCard
      ask={ask}
      line={`${scout} vouched for ${requester}.`}
      requester={requester}
      scout={scout}
      where={where}
      share={share}
      status={status}
      ready={ready}
      note={notes[status]}
      onAccept={accept}
      pinStep={needsPin && (
        <PinStep
          pin={pin}
          state={checkIn}
          from={requester}
          onChange={(value) => { setPin(value); if (checkIn === "wrong" || checkIn === "error") setCheckIn("idle"); }}
          onSubmit={() => void sendPin()}
        />
      )}
    />
  );
}
