"use client";

import { useEffect, useState } from "react";
import type { DemoMode } from "@/lib/quest";

type Status = "ready" | "pending" | "accepted" | "closed" | "error";
type CheckIn = "idle" | "pending" | "wrong" | "done" | "error";

/** A reload must not lose a yes that already went through, so the phone remembers it for this invite. */
function memoryKey(token: string) {
  return `oneaway-helper-${token.slice(-24)}`;
}

function remembered(token: string): { mode: DemoMode; done: boolean } | null {
  try {
    const value = window.localStorage.getItem(memoryKey(token));
    if (value === "human" || value === "simulated") return { mode: value, done: false };
    if (value === "done") return { mode: "human", done: true };
  } catch { /* private window: the page still works without a memory */ }
  return null;
}

function remember(token: string, value: DemoMode | "done") {
  try { window.localStorage.setItem(memoryKey(token), value); } catch { /* optional */ }
}

export function HelperAccept({ token }: { token?: string }) {
  const [status, setStatus] = useState<Status>("ready");
  const [mode, setMode] = useState<DemoMode>("simulated");
  const [checkIn, setCheckIn] = useState<CheckIn>("idle");
  const [pin, setPin] = useState("");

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
      return;
    }
    setStatus("pending");
    try {
      const response = await fetch("/api/invite/" + encodeURIComponent(token), { method: "POST" });
      if (response.ok) {
        const body: { mode?: unknown } | null = await response.json().catch(() => null);
        const picked: DemoMode = body?.mode === "human" ? "human" : "simulated";
        setMode(picked);
        remember(token, picked);
        setStatus("accepted");
      } else {
        setStatus([409, 410].includes(response.status) ? "closed" : "error");
      }
    } catch {
      setStatus("error");
    }
  }

  async function sendPin() {
    if (!token || !/^\d{6}$/.test(pin)) return;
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
    }
  }

  const labels = {
    ready: "",
    pending: "",
    accepted: "",
    closed: "Already taken or expired.",
    error: "Didn’t go through. Tap again.",
  };
  const needsPin = status === "accepted" && mode === "human" && Boolean(token);

  return (
    <>
      <button className="button" data-accepted={status === "accepted"} type="button" onClick={accept} disabled={["pending", "accepted", "closed"].includes(status)}>
        {status === "accepted" ? "You’re in" : status === "pending" ? "Saying yes" : "Yes, I’ll help"}
        <span aria-hidden="true">{status === "accepted" ? "✓" : "↗"}</span>
      </button>
      {labels[status] && <p className="helper-text" role="status">{labels[status]}</p>}
      {needsPin && (
        <form className="pin-form" data-checkin={checkIn} onSubmit={(event) => { event.preventDefault(); void sendPin(); }}>
          <label className="sr-only" htmlFor="pin">PIN from the requester</label>
          <input
            id="pin"
            className="pin-input"
            name="pin"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            placeholder="PIN"
            value={pin}
            disabled={checkIn === "done" || checkIn === "pending"}
            onChange={(event) => {
              setPin(event.target.value.replace(/\D/g, "").slice(0, 6));
              if (checkIn === "wrong" || checkIn === "error") setCheckIn("idle");
            }}
          />
          <button className="button" data-accepted={checkIn === "done"} type="submit" disabled={pin.length !== 6 || checkIn === "pending" || checkIn === "done"}>
            {checkIn === "done" ? "Checked in" : checkIn === "pending" ? "Checking" : "Check in"}
            <span aria-hidden="true">{checkIn === "done" ? "✓" : "↗"}</span>
          </button>
          {checkIn === "wrong" && <p className="helper-text" role="alert">That PIN is wrong.</p>}
          {checkIn === "error" && <p className="helper-text" role="alert">Didn’t go through. Try again.</p>}
        </form>
      )}
    </>
  );
}
