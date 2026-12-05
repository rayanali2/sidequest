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

## Django backend (`ONEAWAY_BACKEND=django`)

`ONEAWAY_BACKEND` picks where the web server sends a run: `agent` (the default, described above) or `django`, the API in `backend/` (SID-110, SID-111). The browser, the run screen, the stage view and the receipt are the same either way. Only the three routes under `app/api/` switch, and the browser still talks only to its own origin, so Django needs no CORS.

```sh
make migrate seed && make backend             # Django on :8000, with the demo personas
cd web && ONEAWAY_BACKEND=django npm run dev  # http://localhost:3000
```

- **Run.** `POST /api/run` creates a quest, presses the one button (`POST /api/quests/{id}/run`) and follows `GET /api/quests/{id}/events/stream`. The requester screen shows it with the "Live run" label. A person answers a Django run, so it is never replayed from the bundled run and the wait for the Scout is not cut off at the stage's search limit.
- **Adapter.** `lib/django/translate.ts` turns Django events (`scout_picked`, `route_vouched`, `invite_sent`, `quest_accepted`, `quest_checked_in`, `quest_completed`, `quest_expired`, `quest_cancelled`) into the frames `createFrameMapper` already reads, in the screen's step order. It is deterministic, so a reconnect replays the log and skips frames the client has (`Last-Event-ID`). `lib/django/client.ts` is a client typed from `contract/openapi.yaml`; `npm run gen:api` regenerates `lib/django/schema.d.ts` after `make contract`.
- **Quest ids.** Django uses UUIDs and the screens validate `q_` plus 16 hex digits, so the web id is the first 16 hex digits of the UUID. The server resolves it back from the account's latest quests, so `/stage/<id>` survives a web restart.
- **Auth.** The web server holds the credentials; nothing reaches the browser. Set `ONEAWAY_DJANGO_BEARER` to a Supabase access token, or leave it empty to use Django's DEBUG-only `X-Dev-User: demo_rayan` from `make seed`. A per-user Supabase sign-in page is the rest of SID-110 and is not built.
- **A whole quest from the browser.** The requester screen shows the Scout link (`POST /api/quests/{id}/scout-link`) with a copy button while the Scout works. After the Helper accepts it shows the check-in PIN (`.../checkin-code`, renewed every 60 seconds) and, once the Helper has checked in, "It happened" (`.../confirm`); the quest completes when the Helper confirms too, and the split and receipt follow. `app/api/quests/[id]/[action]` forwards those three calls with the requester's credentials; in agent mode they answer 404 and the screen is unchanged.
- **Stand-ins and takeover.** With `STAND_IN_MODE=demo` and `manage.py run_timeouts` running, an unanswered Django quest is vouched and accepted by the AI stand-ins. The adapter holds the stand-in's accept frame for its `stand_in_reply` words so the run screen shows them with the "AI" mark. On `/h/<token>` a card with `accepted_by_stand_in` asks the real Helper to confirm or decline (a `takeover` event, no second `quest_accepted`), and `vouch_by_stand_in` marks the vouch. The adapter ignores `takeover`: the run screen never steps backwards. Screenshots: `screenshots/django-standin-*.png`.
- **QR check-in.** The requester screen shows a QR beside the PIN; it opens `/c/<code>`, whose one tap posts `POST /api/checkin/<code>` through `app/api/checkin/` (Django mode only). `screenshots/django-qr-390.png`.
- **What Django still lacks** is in [`submission/backend-gaps.md`](../submission/backend-gaps.md): the Helper's name before they accept, and a second hop after a decline.

**Token links.** `/s/<token>` is the Scout page: the ask, when and where, the Scout's share, the suggested Helpers (name and title), then Vouch, the three forward options (send for me, share, copy) or decline. It reads `GET /api/scout/<token>` and posts to `/vouch`, `/forward` and `/decline` through `app/api/scout/`, so the browser stays on this origin. `/h/<token>` is the Helper page, on the Helper link API: the card (ask, who vouched, where, when, their share), Yes or "Not this time", then the PIN the requester reads out, then "It happened". It reads `GET /api/helper/<token>` and posts `accept`, `decline`, `opt-out`, `checkin` and `confirm` through `app/api/helper/`, and the card's `status` resumes it after a reload. `/helper` (agent mode) is unchanged. Screenshots: `screenshots/django-*.png` (requester at 1280, Scout and Helper at 390) from one run in the browser.

## Parts to lift

- `app/globals.css` defines the palette, system typography, spacing, controls, relay and motion tokens.
- `lib/field.ts` is the face field: one canvas, a tunnel of faces, a camera that follows the route. It only reacts to `update()` with what the stream has produced, keeps 60fps on a laptop, draws fewer and smaller faces on phones, and cuts instead of tweening with reduced motion. `lib/people.ts` draws the portraits.
- `components/ui/endless.tsx` and `components/ui/team-showcase.tsx` are the supplied 21st.dev components. The run no longer uses them (the field is the corridor, with faces), but they stay as parts to lift.
- `lib/quest.ts` defines `QuestEvent` and the fixture. `lib/agent-stream.ts` translates SSE frames to the same event type.
- `screenshots/` contains the requester entry, the scan, the Scout and Helper reveals, the invite with its QR (1280px), the finished run, the Helper page, the receipt, and the stage view at 390px and 1280px.
