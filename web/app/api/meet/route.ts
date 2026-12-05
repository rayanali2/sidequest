import { operatorOk } from "@/lib/operator";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The people added by hand while standing in the room, and the Scouts they can be added to.
 * Every call needs the operator code (x-operator-code) and answers 404 without it, so the route does not
 * exist for anyone else. Nothing else in the web reads or writes contacts.
 */

interface RoomPerson { id: string; name: string; role: string; vouch: string; scout_id: string; scout_name: string }
interface Scout { id: string; name: string }

const none = () => new Response(null, { status: 404 });
const agent = () => process.env.ONEAWAY_AGENT_URL?.replace(/\/+$/, "") ?? "";

async function room(base: string): Promise<{ people: RoomPerson[]; scouts: Scout[] } | null> {
  try {
    const response = await fetch(base + "/in-room", { cache: "no-store", signal: AbortSignal.timeout(4000) });
    if (!response.ok) return null;
    const body = (await response.json()) as { people?: RoomPerson[]; scouts?: Scout[] };
    return { people: body.people ?? [], scouts: body.scouts ?? [] };
  } catch {
    return null;
  }
}

const line = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

export async function GET(request: Request) {
  if (!operatorOk(request.headers.get("x-operator-code"))) return none();
  const base = agent();
  if (!base) return none();
  const found = await room(base);
  return found ? Response.json(found, { headers: { "Cache-Control": "no-store" } }) : Response.json({ error: "The agent is not answering." }, { status: 502 });
}

export async function POST(request: Request) {
  if (!operatorOk(request.headers.get("x-operator-code"))) return none();
  const base = agent();
  if (!base) return none();
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Send a name and what they do." }, { status: 400 });
  }
  const name = line(body.name, 80);
  const role = line(body.role, 80);
  const rawVouch = typeof body.vouch === "string" ? body.vouch.replace(/\s+/g, " ").trim() : "";
  if (!name || !role) return Response.json({ error: "A name and what they do, please." }, { status: 400 });
  if (rawVouch.length > 280) return Response.json({ error: "One line, at most 280 characters." }, { status: 400 });
  const found = await room(base);
  if (!found) return Response.json({ error: "The agent is not answering." }, { status: 502 });
  // The Scout must be one the agent knows: nobody is added to an arbitrary address book.
  const scout = found.scouts.find((row) => row.id === body.scout_id);
  if (!scout) return Response.json({ error: "Pick a Scout." }, { status: 400 });
  try {
    const added = await fetch(`${base}/users/${encodeURIComponent(scout.id)}/contacts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify([{ name, role, tags: ["in-room"], vouch: rawVouch }]),
      signal: AbortSignal.timeout(4000),
    });
    if (!added.ok) return Response.json({ error: "The agent would not take that." }, { status: 502 });
    const result = (await added.json()) as { added?: number };
    if (!result.added) return Response.json({ error: `${name} is already in ${scout.name}’s contacts.` }, { status: 409 });
  } catch {
    return Response.json({ error: "The agent is not answering." }, { status: 502 });
  }
  return Response.json(await room(base), { status: 201, headers: { "Cache-Control": "no-store" } });
}

export async function DELETE(request: Request) {
  if (!operatorOk(request.headers.get("x-operator-code"))) return none();
  const base = agent();
  if (!base) return none();
  const id = new URL(request.url).searchParams.get("id") ?? "";
  const found = await room(base);
  if (!found) return Response.json({ error: "The agent is not answering." }, { status: 502 });
  // Only a person added from this page can be removed from it.
  const person = found.people.find((row) => row.id === id);
  if (!person) return Response.json({ error: "No such person." }, { status: 404 });
  try {
    await fetch(`${base}/users/${encodeURIComponent(person.scout_id)}/contacts/${encodeURIComponent(person.id)}`, { method: "DELETE", signal: AbortSignal.timeout(4000) });
  } catch {
    return Response.json({ error: "The agent is not answering." }, { status: 502 });
  }
  return Response.json(await room(base), { headers: { "Cache-Control": "no-store" } });
}
