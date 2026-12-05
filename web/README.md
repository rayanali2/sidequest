# OneAway web prototype

```sh
npm ci
npm run build
npm run start -- --hostname 0.0.0.0
```

The requester screen is at `/`, the standalone Helper preview is at `/helper`, and the simulated receipt is at `/receipt`. For a phone on the same Wi-Fi, open `http://<computer-LAN-IP>:3000/helper`. Open the requester on that same LAN origin to share a Helper preview URL that includes the current ask.

Enter an ask and select **Run quest** once. The run finds a Scout, names them full screen, finds the Helper through the Scout, names them, sends the invite, waits for the Helper's yes, checks in, and shows the CAD split and a finish card with the time it took. A QR code for the Helper link appears while the invite waits (on a LAN or hosted origin only). Lines written by an AI stand-in carry an "AI stand-in" badge; a real phone accept does not. The bundled run uses the demo cast and a $20 test reward. The Helper preview demonstrates the Helper’s action independently.

**Stage view.** `/stage/<questId>` follows one quest from the same stream in large type for the back of a room. The requester screen links to it ("Stage view") once the run starts. Each hop lights only when its event arrives.

## Event stream

Set `ONEAWAY_AGENT_URL` in `.env.local` or in the web server environment to use the agent service. The browser keeps its connection on the OneAway origin, so the agent can run on the same computer over loopback. The web server starts `POST /quests/run` and proxies the agent’s SSE stream to the browser. When running the [agent demo](../agent/DEMO.md) on a LAN, set the agent’s `PUBLIC_BASE_URL` to its LAN origin so its signed Helper invite opens on the phone. Set `SIM_DELAY_MS=15000` to allow time for the Helper to accept before the simulated cast acts. After a phone accepts, the agent still simulates the PIN check-in so the run reaches the receipt.

**Human mode.** With the agent on `DEMO_MODE=human`, nothing is simulated. The requester screen reads "Live run", shows the PIN once the phone has accepted, and waits. The Helper page gets a PIN box after "Yes, I'll help", and the Helper types the PIN the requester reads out (`/api/invite/<token>/checkin`). If nobody answers, the agent expires the quest and the screen says "No one answered in time"; a human run is never replayed from the bundled run. The PIN is the one secret the requester stream carries, and only in human mode.

**Reconnect.** The browser keeps the quest id and the last event id. If the connection drops (Wi-Fi, a restarted web server) it reopens `/api/quests/<id>/events` with `Last-Event-ID` and carries on without repeating or losing a step. The agent sends a heartbeat every 15 seconds; 40 seconds of silence counts as a dead link. A simulated run gives up after three failed tries and carries on with the bundled run; a human run keeps trying for ten minutes.

The browser never sees the contact book. `lib/redact.ts` re-frames the agent stream and keeps only names, roles, companies, reasons, the invite link, the contact channel word (email, text, LinkedIn), the vouch line and the split. Emails, phone numbers, PINs and delivery logs are dropped on the server.

The UI falls back to the bundled run when the agent is unset, unavailable, or does not open the event stream within three seconds. If the stream breaks halfway through, the bundled run carries on from the same step with the names already found; the screen never restarts.
Pacing: the agent holds after each person is named (`REVEAL_MS`), the screen shows each reveal for about 3.8 seconds, and a search always shows for at least 2.4 seconds even when a recorded answer is instant.

## Parts to lift

- `app/globals.css` defines the palette, system typography, spacing, controls, relay and motion tokens.
- `components/ui/endless.tsx` uses the supplied 3D corridor with candidate artwork and live copy passed as props. It skips tweening with reduced motion.
- `components/ui/team-showcase.tsx` uses the supplied member grid with candidates from the run. The artwork is generated locally from fictional candidate records.
- `lib/quest.ts` defines `QuestEvent` and the fixture. `lib/agent-stream.ts` translates SSE frames to the same event type.
- `screenshots/` contains the requester entry, the corridor, the Scout and Helper reveals, the invite with its QR (1280px), the finished run, the Helper page, the receipt, and the stage view at 390px and 1280px.
