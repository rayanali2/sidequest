"use client";

import { useState } from "react";

export function HelperAccept() {
  const [accepted, setAccepted] = useState(false);
  return (
    <>
      <button className="button" type="button" onClick={() => setAccepted(true)} disabled={accepted}>
        {accepted ? "Quest accepted" : "Accept quest"}
        <span aria-hidden="true">{accepted ? "✓" : "↗"}</span>
      </button>
      <p className="helper-text" role="status">
        {accepted ? "You accepted the sample quest. Meet at Demo Hall to help." : "This acceptance is a simulation."}
      </p>
    </>
  );
}
