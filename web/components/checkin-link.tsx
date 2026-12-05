"use client";

import { useRef, useState } from "react";
import { useHydrated } from "@/lib/hydrated";
import { useKeepAwake } from "@/lib/wake-lock";

type State = "idle" | "pending" | "done" | "invalid" | "expired" | "notnow" | "error";

/**
 * The QR path: the Requester's QR opens /c/<code> on the Helper's phone. One tap posts the code to
 * POST /api/checkin/<code> (contract/openapi.yaml, `checkin_code`). The tap is deliberate, so a link
 * preview or a scanner app that opens the page never checks anyone in. The same code twice is a yes.
 */
export function CheckinLink({ code }: { code: string }) {
  const [state, setState] = useState<State>("idle");
  const sending = useRef(false);
  const ready = useHydrated();
  useKeepAwake(state === "idle" || state === "pending" || state === "error");

  async function checkIn() {
    // A double tap lands before the button is disabled: only the first goes out.
    if (sending.current) return;
    sending.current = true;
    setState("pending");
    try {
      const response = await fetch(`/api/checkin/${encodeURIComponent(code)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      setState(response.ok ? "done" : response.status === 403 ? "invalid" : response.status === 410 ? "expired" : response.status === 409 ? "notnow" : "error");
    } catch {
      setState("error");
    } finally {
      sending.current = false;
    }
  }

  if (state === "done") {
    return (
      <>
        <p className="kicker"><span className="signal" aria-hidden="true" /> Checked in</p>
        <article className="stub" data-checkin="done">
          <h1 className="display stub-title">You’re checked in.</h1>
          <p className="helper-text">When it’s done, open your link and tap “It happened”.</p>
        </article>
      </>
    );
  }
  if (state === "invalid" || state === "expired" || state === "notnow") {
    return (
      <article className="stub" data-checkin={state}>
        <h1 className="display stub-title">{state === "expired" ? "That code expired." : state === "notnow" ? "Not right now." : "That code isn’t valid."}</h1>
        <p className="helper-text">
          {state === "notnow" ? "This quest can’t check in at the moment." : "Ask them to show the new code, then scan it again."}
        </p>
      </article>
    );
  }
  return (
    <>
      <p className="kicker"><span className="signal" aria-hidden="true" /> You’re here</p>
      <article className="stub" data-checkin={state}>
        <h1 className="display stub-title ask">Check in</h1>
        <p className="helper-text">Tap once you’re with them. This confirms you showed up.</p>
        <button className="button" type="button" onClick={checkIn} disabled={!ready || state === "pending"}>
          {state === "pending" ? "Checking in" : "Check in"}<span aria-hidden="true">↗</span>
        </button>
        {state === "error" && <p className="helper-text" role="alert">Didn’t go through. Tap again.</p>}
      </article>
    </>
  );
}
