"use client";

import { useState } from "react";
import { mine, type Consent } from "@/lib/visitor";

const first = (name: string) => name.trim().split(/\s+/)[0] || "them";

/**
 * What one friend may do with this person's network. Both are off until switched on, either can be
 * switched off again at any time, and the server is what enforces them.
 */
export function ConsentToggles({ consent, onChange }: { consent: Consent; onChange: (next: Consent) => void }) {
  const [note, setNote] = useState("");
  const name = first(consent.requester.display_name);

  async function set(change: Partial<Pick<Consent, "routing_allowed" | "mention_allowed">>) {
    setNote("");
    const before = consent;
    onChange({ ...consent, ...change }); // show it at once; put it back if the server says no
    const result = await mine<Consent>(`consents/${consent.requester.id}`, "PATCH", change);
    if (result.data) onChange(result.data);
    else { onChange(before); setNote(result.message); }
  }

  return (
    <fieldset className="consent">
      <legend className="sr-only">What {name} may do</legend>
      <label>
        <input type="checkbox" checked={consent.routing_allowed} onChange={(event) => void set({ routing_allowed: event.target.checked })} />
        <span><b>Let {name}’s quests come to me</b>When {name} needs a hand, OneAway may ask me who I know. {name} never sees my contacts.</span>
      </label>
      <label>
        <input type="checkbox" checked={consent.mention_allowed} disabled={!consent.routing_allowed} onChange={(event) => void set({ mention_allowed: event.target.checked })} />
        <span><b>Invites may say I referred them</b>The person I pick sees my name on the invite.</span>
      </label>
      {note && <p className="helper-text" role="alert">{note}</p>}
    </fieldset>
  );
}
