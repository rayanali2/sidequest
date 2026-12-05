"use client";

import { useState } from "react";

export function HelperAccept({ token }: { token?: string }) {
  const [status, setStatus] = useState<"ready" | "pending" | "accepted" | "closed" | "error">("ready");

  async function accept() {
    if (!token) {
      setStatus("accepted");
      return;
    }
    setStatus("pending");
    try {
      const response = await fetch("/api/invite/" + encodeURIComponent(token), { method: "POST" });
      setStatus(response.ok ? "accepted" : [409, 410].includes(response.status) ? "closed" : "error");
    } catch {
      setStatus("error");
    }
  }

  const labels = {
    ready: "No install, no account. Demo only: nothing is charged.",
    pending: "Telling OneAway…",
    accepted: token ? "You’re in. Watch the requester’s screen." : "You’re in. Meet in Toronto to help.",
    closed: "This invite was already taken or has expired.",
    error: "That didn’t go through. Tap to try again.",
  };

  return (
    <>
      <button className="button" data-accepted={status === "accepted"} type="button" onClick={accept} disabled={["pending", "accepted", "closed"].includes(status)}>
        {status === "accepted" ? "You’re in" : status === "pending" ? "Saying yes" : "Yes, I’ll help"}
        <span aria-hidden="true">{status === "accepted" ? "✓" : "↗"}</span>
      </button>
      <p className="helper-text" role="status">{labels[status]}</p>
    </>
  );
}
