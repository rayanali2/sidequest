"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import "@/components/meet.css";

interface RoomPerson { id: string; name: string; role: string; vouch: string; scout_id: string; scout_name: string }
interface Scout { id: string; name: string }
interface Room { people: RoomPerson[]; scouts: Scout[] }

const MAX = 280;

/**
 * "I just met someone": three fields and a Scout, built for a thumb. The person is added to that Scout's contacts,
 * so an ask that names what they do is routed to them, and the line typed here is the vouch that goes out, word for word.
 */
export function Meet({ code }: { code: string }) {
  const [room, setRoom] = useState<Room>({ people: [], scouts: [] });
  const [loaded, setLoaded] = useState(false);
  const [scoutId, setScoutId] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [vouch, setVouch] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const nameField = useRef<HTMLInputElement>(null);
  const sending = useRef(false);

  const take = useCallback((next: Room | null) => {
    if (!next) return;
    setRoom(next);
    // Jimmy Chung is who the operator is, so he is who the page starts on.
    setScoutId((current) => current || next.scouts.find((scout) => scout.name === "Jimmy Chung")?.id || next.scouts[0]?.id || "");
  }, []);

  const call = useCallback(async (method: "GET" | "POST" | "DELETE", options: { body?: unknown; id?: string } = {}) => {
    const response = await fetch(`/api/meet${options.id ? `?id=${encodeURIComponent(options.id)}` : ""}`, {
      method,
      cache: "no-store",
      headers: { "x-operator-code": code, ...(options.body ? { "Content-Type": "application/json" } : {}) },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const data = (await response.json().catch(() => null)) as (Room & { error?: string }) | null;
    return { ok: response.ok, data, error: data?.error ?? "" };
  }, [code]);

  useEffect(() => {
    let live = true;
    void call("GET").then((result) => {
      if (!live) return;
      setLoaded(true);
      if (result.ok) take(result.data);
      else setNote(result.error || "The agent is not answering.");
    }).catch(() => { if (live) { setLoaded(true); setNote("The agent is not answering."); } });
    return () => { live = false; };
  }, [call, take]);

  async function add(event: React.FormEvent) {
    event.preventDefault();
    if (sending.current || !name.trim() || !role.trim() || !scoutId) return;
    sending.current = true;
    setBusy(true);
    setNote("");
    try {
      const result = await call("POST", { body: { name, role, vouch, scout_id: scoutId } });
      if (result.ok) {
        take(result.data);
        setNote(`${name.trim()} is in.`);
        setName("");
        setRole("");
        setVouch("");
        nameField.current?.focus();
      } else setNote(result.error || "That did not go through.");
    } catch {
      setNote("The agent is not answering.");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setNote("");
    try {
      const result = await call("DELETE", { id });
      if (result.ok) take(result.data);
      else setNote(result.error || "That did not go through.");
    } catch {
      setNote("The agent is not answering.");
    }
  }

  return (
    <article className="meet" aria-labelledby="meet-title">
      <h1 className="meet-title" id="meet-title">Just met someone</h1>
      <form className="meet-form" onSubmit={add} aria-label="Add a person in the room">
        <label htmlFor="meet-name">Their name</label>
        <input id="meet-name" ref={nameField} autoComplete="off" autoCapitalize="words" maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
        <label htmlFor="meet-role">What they do</label>
        <input id="meet-role" autoComplete="off" maxLength={80} value={role} onChange={(event) => setRole(event.target.value)} />
        <label htmlFor="meet-vouch">One line from you</label>
        <input id="meet-vouch" autoComplete="off" maxLength={MAX} value={vouch} onChange={(event) => setVouch(event.target.value)} />
        <label htmlFor="meet-scout">Added to</label>
        <select id="meet-scout" value={scoutId} onChange={(event) => setScoutId(event.target.value)}>
          {room.scouts.map((scout) => <option key={scout.id} value={scout.id}>{scout.name}</option>)}
        </select>
        <button className="meet-add" type="submit" disabled={busy || !name.trim() || !role.trim() || !scoutId}>Add</button>
      </form>
      <p className="meet-note" role="status" aria-live="polite">{note}</p>
      <section aria-label="In the room">
        {loaded && room.people.length === 0 && <p className="meet-empty">Nobody added yet.</p>}
        <ul className="meet-list">
          {room.people.map((person) => (
            <li key={person.id}>
              <span className="meet-who"><b>{person.name}</b> <span>{person.role} · {person.scout_name.split(/\s+/)[0]}</span></span>
              <button className="meet-remove" type="button" aria-label={`Remove ${person.name}`} onClick={() => void remove(person.id)}>Remove</button>
            </li>
          ))}
        </ul>
      </section>
    </article>
  );
}
