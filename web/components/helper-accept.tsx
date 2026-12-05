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
    ready: "This acceptance is a simulation.",
    pending: "Confirming with OneAway…",
    accepted: token ? "You accepted the demo quest. OneAway will simulate check-in." : "You accepted the sample quest. Meet at Demo Hall to help.",
    closed: "This invite was already accepted or has expired.",
    error: "OneAway couldn’t accept the invite. Try again.",
  };

  return (
    <>
      <button className="button" type="button" onClick={accept} disabled={["pending", "accepted", "closed"].includes(status)}>
        {status === "accepted" ? "Quest accepted" : "Accept quest"}
        <span aria-hidden="true">{status === "accepted" ? "✓" : "↗"}</span>
      </button>
      <p className="helper-text" role="status">{labels[status]}</p>
    </>
  );
}
