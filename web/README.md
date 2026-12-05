# OneAway web prototype

```sh
npm ci
npm run build
npm run start -- --hostname 0.0.0.0
```

The requester screen is at `/`, the standalone Helper preview is at `/helper`, and the simulated receipt is at `/receipt`. For a phone on the same Wi-Fi, open `http://<computer-LAN-IP>:3000/helper`. Open the requester on that same LAN origin to share a Helper preview URL that includes the current ask.

Type the ask, or press the mic and say it (browser Web Speech API; the mic is hidden where the browser has none), then press Enter. That is the whole interface. The screen becomes a field of faces, the agent scans it, and every stage follows a real event from the stream: candidates light up and the rest fall away, the chosen Scout locks in, the camera flies on into their network, the route draws through to the Helper, the invite goes out, the Helper's yes lands, the check-in closes, and the CAD split settles under the two faces that earned it. A QR code for the Helper link appears while the invite waits (on a LAN or hosted origin only). Lines written by an AI stand-in carry an "AI" mark; a real phone accept does not. The bundled run uses the demo cast and a $20 test reward.

**Faces.** A person is a photo when `agent/demo/scenario.json` gives them a `photo` (a plain file name in `public/people/`, for example `"photo": "rythm.jpg"`), otherwise a monochrome monogram portrait drawn in the browser. Only file names from that folder are accepted; nothing is fetched from elsewhere, and no photos are bundled. The crowd behind them is anonymous, soft-focus and generated; it stands for the rest of the network, not for named contacts. Add photos you have the right to use.

**Stage view.** `/stage/<questId>` follows one quest from the same stream in large type for the back of a room. The requester screen links to it ("Stage view") once the run starts. Each hop lights only when its event arrives.

## Event stream

Set `ONEAWAY_AGENT_URL` in `.env.local` or in the web server environment to use the agent service. The browser keeps its connection on the OneAway origin, so the agent can run on the same computer over loopback. The web server starts `POST /quests/run` and proxies the agent’s SSE stream to the browser. When running the [agent demo](../agent/DEMO.md) on a LAN, set the agent’s `PUBLIC_BASE_URL` to its LAN origin so its signed Helper invite opens on the phone. Set `SIM_DELAY_MS=15000` to allow time for the Helper to accept before the simulated cast acts. After a phone accepts, the agent still simulates the PIN check-in so the run reaches the receipt.

**Human mode.** With the agent on `DEMO_MODE=human`, nothing is simulated. The requester screen reads "Live run", shows the PIN once the phone has accepted, and waits. The Helper page gets a PIN box after "Yes, I'll help", and the Helper types the PIN the requester reads out (`/api/invite/<token>/checkin`). If nobody answers, the agent expires the quest and the screen says "No one answered in time"; a human run is never replayed from the bundled run. The PIN is the one secret the requester stream carries, and only in human mode.

**Reconnect.** The browser keeps the quest id and the last event id. If the connection drops (Wi-Fi, a restarted web server) it reopens `/api/quests/<id>/events` with `Last-Event-ID` and carries on without repeating or losing a step. The agent sends a heartbeat every 15 seconds; 40 seconds of silence counts as a dead link. A simulated run gives up after three failed tries and carries on with the bundled run; a human run keeps trying for ten minutes.

The browser never sees the contact book. `lib/redact.ts` re-frames the agent stream and keeps only names, roles, companies, reasons, the invite link, the contact channel word (email, text, LinkedIn), the vouch line and the split. Emails, phone numbers, PINs and delivery logs are dropped on the server.

The UI falls back to the bundled run when the agent is unset, unavailable, or does not open the event stream within three seconds. If the stream breaks halfway through, the bundled run carries on from the same step with the names already found; the screen never restarts.
Pacing: the agent holds after each person is named (`REVEAL_MS`), the field plays each reveal out before the next event can move it on (about five seconds), and a search always shows for at least 2.4 seconds even when a recorded answer is instant.

## Parts to lift

- `app/globals.css` defines the palette, system typography, spacing, controls, relay and motion tokens.
- `lib/field.ts` is the face field: one canvas, a tunnel of faces, a camera that follows the route. It only reacts to `update()` with what the stream has produced, keeps 60fps on a laptop, draws fewer and smaller faces on phones, and cuts instead of tweening with reduced motion. `lib/people.ts` draws the portraits.
- `components/ui/endless.tsx` and `components/ui/team-showcase.tsx` are the supplied 21st.dev components. The run no longer uses them (the field is the corridor, with faces), but they stay as parts to lift.
- `lib/quest.ts` defines `QuestEvent` and the fixture. `lib/agent-stream.ts` translates SSE frames to the same event type.
- `screenshots/` contains the requester entry, the scan, the Scout and Helper reveals, the invite with its QR (1280px), the finished run, the Helper page, the receipt, and the stage view at 390px and 1280px.
