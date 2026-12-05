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
    ready: "",
    pending: "",
    accepted: "",
    closed: "Already taken or expired.",
    error: "Didn’t go through. Tap again.",
  };

  return (
    <>
      <button className="button" data-accepted={status === "accepted"} type="button" onClick={accept} disabled={["pending", "accepted", "closed"].includes(status)}>
        {status === "accepted" ? "You’re in" : status === "pending" ? "Saying yes" : "Yes, I’ll help"}
        <span aria-hidden="true">{status === "accepted" ? "✓" : "↗"}</span>
      </button>
      {labels[status] && <p className="helper-text" role="status">{labels[status]}</p>}
    </>
  );
}
