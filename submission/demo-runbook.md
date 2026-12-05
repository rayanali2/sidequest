# OneAway — stage demo runbook

Goal: prove the trusted two-hop loop inside the pitch's 105-second demo window (0:50–2:35). Never present a recorded, static, or test run as live. Preset contacts may prepare the scenario, and pre-arranged participants may be used, but every AI-answered Scout vouch or Helper acceptance must be called an **AI stand-in**.

Use the v5 quest-state names in stage narration: **created, scouting, vouched, accepted, checked in, completed**.

## Current implementation references

- `agent/README.md` and `agent/DEMO.md`: the verified stage service and its preset cast (Rayan → Rythm Panchal → Runbo Li, CEO of Magic Hour; edit `agent/demo/scenario.json`).
- `web/README.md`: the requester UI, Helper accept page, receipt, and stage view.
- Both run on Node 22.13 or newer. Neither needs a database server; the agent uses a SQLite file.
- The `agent/` prototype still has legacy internal names in places. Do not use those names in narration; use the v5 state names above.

## Hardware checklist

- [ ] Presenter laptop, charged, with power adapter.
- [ ] Requester device: laptop or phone signed in and ready.
- [ ] Scout phone: available when Rythm Panchal will vouch live; otherwise the vouch will be an AI stand-in and must be labeled that way.
- [ ] Helper phone: available when Runbo Li will accept live; strongly prefer a real phone accept when possible.
- [ ] Backup phone or laptop already signed in.
- [ ] Battery pack + cables.
- [ ] HDMI/USB-C adapter or whatever the room uses.
- [ ] Hotspot-capable phone with enough data.
- [ ] Offline/prerecorded honest backup video stored locally, not only in cloud storage.
- [ ] Printed or local note with emergency URLs, demo PIN procedure, stand-in disclosure lines, and reset steps. Redact secrets.

## Software/service start

Find the laptop's LAN address first (`ipconfig getifaddr en0`, called `LAN_IP` below). Use the hotspot's address if the venue Wi-Fi blocks device-to-device traffic.
`OPENROUTER_API_KEY` comes from the shell environment. Never write it into a file in the repo. The `grok` CLI must already be logged in.

One-time install, from the repository root:

```sh
(cd agent && npm install)
(cd web && npm install && npm run build)
```

Terminal 1, agent (listens on 0.0.0.0:8787, prints the Helper link and a QR code, then plays the preset cast):

```sh
cd agent
export OPENROUTER_API_KEY=...   # from your password manager, not from git
PUBLIC_BASE_URL=http://LAN_IP:8787 SIM_DELAY_MS=30000 npm run demo
```

`SIM_DELAY_MS=30000` is the window a real phone has to scan the QR and tap yes before the AI stand-in answers for the Helper. The window opens when the invite appears and closes the moment anyone accepts; a phone accept is followed by the automated PIN check-in about 2.5 seconds later, a stand-in accept by one after 4 seconds. A full run is about 45–50 seconds with the 30 second window, about 30 seconds with `SIM_DELAY_MS=15000`. `npm run demo` also plays one warm-up run at boot (its terminal QR is for that run, not the one you press); clear it with `npm run demo:reset`.

**Genuine human-driven run (`DEMO_MODE=human`).** Use this for the judged run. No AI stand-in accepts or checks in: the Helper must open the link on a real phone, tap yes, and type the PIN the requester reads out. Start the agent with the mode switched and nothing else changed:

```sh
cd agent
DEMO_MODE=human PUBLIC_BASE_URL=http://LAN_IP:8787 HUMAN_TIMEOUT_MS=600000 npm run demo
```

`SIM_DELAY_MS` and `SIM_CHECKIN_MS` are ignored in this mode. The requester screen reads **Live run** instead of **Simulated demo**, shows the 6-digit PIN large once the phone has accepted, and the Helper's page grows a PIN box after **Yes, I'll help**. `HUMAN_TIMEOUT_MS` is how long each wait (the accept, then the check-in) may last; 10 minutes above, 30 by default. When nobody answers in time the quest ends as **EXPIRED** and the screen says "No one answered in time". It is never completed for you, and the screen never plays the bundled run in its place. The Scout's vouch line is still drafted by a model and keeps its **AI stand-in** badge in both modes; human mode makes only the Helper's accept and check-in real. The $20 split is still simulated money in both modes. Default (`DEMO_MODE=simulated`) keeps the stand-ins and is for rehearsal and for rooms with no second phone; say so if you use it.

Terminal 2, web UI (production build, reachable from phones):

```sh
cd web
ONEAWAY_AGENT_URL=http://127.0.0.1:8787 npm run start -- --hostname 0.0.0.0
```

Requester screen: `http://LAN_IP:3000`. The phone scans the QR that appears under **Invite** while the run waits for the Helper (it points at `http://LAN_IP:3000/helper?...&token=...`), so open the requester on the LAN origin, not on `localhost`; on `localhost` the QR is hidden. The phone icon in the header (**Helper link**) is the same link if the camera fails. The screen icon in the header (**Stage view**) opens `/stage/<questId>` in large type for a second screen or projector; it follows the same quest and lights each hop only when its real event arrives.

Seed/reset: there is no separate seed step. The scenario is `agent/demo/scenario.json`; every Enter on the ask creates a fresh quest. Between rehearsals run `cd agent && npm run demo:reset`: it clears every quest, event and ledger row and the fallback log, on the running agent or directly on the file. The web server does not need a restart.

Health check: `curl http://LAN_IP:8787/health` returns `{"ok":true,"mode":"simulated"}` (or `"human"`). `curl http://LAN_IP:8787/metrics` lists per-quest timings. `agent/data/demo.log` records every stage that fell back to the recorded fixture (for example `reason=grok timed out after 8000ms`).

Rehearsal-only checks:

```sh
(cd agent && npm test)            # unit tests plus the end-to-end test: boots the agent, runs one quest in each mode, no keys or network needed
(cd agent && npm run dry-run)     # replay of the recorded fixture, every event marked replay
```

### When the Django backend is wired

```sh
docker compose up --build
```

Use the compose stack only after the Django backend is wired into this stage flow. Until then, keep the verified `agent/` and `web/` commands above as the demo path.

What falls back, and what the UI shows: if the agent is stopped or does not open the event stream within 3 seconds, the web UI plays its bundled run (same cast, paced like a live run, about 40 seconds). If the agent dies halfway, the screen carries on from the same step instead of restarting. If only the connection drops (Wi-Fi blip, web server restart), the screen reopens the same quest from the last event it saw and nothing is lost or repeated; the agent sends a heartbeat every 15 seconds, so 40 seconds of silence counts as a dead link. In human mode the bundled run is never used: the screen keeps reconnecting for ten minutes, then says it was interrupted. The agent probes OpenRouter once (1.5 seconds) before each run; if it is unreachable, every model stage uses `agent/fixtures/discovery.json` or the scenario script at once. An OpenRouter stage that is reachable but slow gives up after 6 seconds; the Grok stage gets 30 seconds and runs beside the rest of the run. None of this is flagged on screen; say so honestly if asked. `GET /quests/:id` and `data/demo.log` show every fallback. Lines an AI stand-in played — Rythm Panchal's vouch and Runbo Li's accept when no phone answers — carry the **AI stand-in** badge; a real phone accept does not. In the current verified prototype the Scout vouch is model-drafted unless a wired v5 backend records a human Scout action, so never present that line as human unless the human really supplied it.

The browser only receives names, titles, reasons, the invite link, the contact channel, the vouch line and the split. Emails, phone numbers and PINs stay on the agent. In the v5 product story, the Scout's contacts stay private to the Scout and are never shown to the requester.

Static visual fallback:

```sh
open design/index.html
```

Only if `design/` exists locally. Do not use it as the primary live proof; it has fictional sample content and no real backend state.

## Cross-device check (do once, on the venue network)

The Helper link and the stage route must open from a second device on the same network, using the laptop's LAN address, never `localhost`.

1. `LAN_IP=$(ipconfig getifaddr en0)`; start both services as above.
2. On the requester laptop, open `http://LAN_IP:3000`. (On `localhost` the QR is hidden on purpose.)
3. On a phone on the same network, open `http://LAN_IP:3000/stage/<questId>` (the screen icon, **Stage view**) and the **Helper link** (the phone icon). Both must load with no horizontal scroll at phone width; the Helper page must show the **Yes, I'll help** button.
4. A phone-hotspot or guest network that isolates clients ("AP isolation") shows up here as the page not loading. Use the hotspot below.

## Hotspot fallback

Use it when the venue Wi-Fi blocks device-to-device traffic or drops.

1. Turn on Personal Hotspot on a phone that is not one of the demo phones. Join the laptop, the Scout/Helper phone and any requester device to it.
2. Read the laptop's new address: `ipconfig getifaddr en0` (typically `172.20.10.x`). It is a different `LAN_IP`.
3. Restart the agent with the new address: `PUBLIC_BASE_URL=http://NEW_LAN_IP:8787` (and `DEMO_MODE=human` if that is the run). Restarting the web server is not needed; it reads the browser's own origin.
4. Run `cd agent && npm run demo:reset`, then re-open the requester at `http://NEW_LAN_IP:3000`. Old Helper links and QR codes from the old network are dead; scan the new one.
5. The hotspot has no internet if the phone has no data. The agent then uses its recordings for the model stages (it probes OpenRouter for 1.5 seconds first), and the run still works.

## Network checklist

- [ ] Confirm venue Wi-Fi name/password before rehearsal.
- [ ] Join presenter laptop, requester device, Scout phone, and Helper phone to the same correct network **or** confirm the production service is reachable from each device's own network.
- [ ] Disable VPNs/proxies that block local or hosted service traffic.
- [ ] Open the health-check URL on every device.
- [ ] Send one test Helper link through the actual share channel; if a human Scout vouch is wired, send one test Scout link too.
- [ ] Confirm links open in mobile Safari/Chrome without install or unexpected login.
- [ ] Prepare hotspot as backup (steps above): `[[FILL: hotspot name]]` / password stored privately.
- [ ] If using SMS/provider messaging, confirm trial-recipient restrictions before relying on it.

## Preset live scenario

The scenario file is `agent/demo/scenario.json`. Before judging, confirm it matches the consenting people below and re-run `npm run record-demo` if you want the fallback fixture to match. Do not use fictional sample contacts in the judged run.

Document cast key: `[SCOUT]` = Rythm Panchal; `[HELPER]` = Runbo Li. Use the names from this line when reading bracketed stage directions aloud.

- Requester: Rayan
- Demo operator/backup narrator: Jimmy
- Scout (first degree): Rythm Panchal, Magic Hour; Rayan knows them personally; role left editable in `scenario.json`
- Helper (second degree, from Rythm's own contacts): Runbo Li, CEO of Magic Hour; Rayan knows them personally; placeholder email on file, so set a real one before sending a real invite
- Quest ask: `I want an intro to a CEO` (Toronto, this week)
- Reward: `$20 CAD` in Stripe test mode with a Stripe test card. No real money moves.
- Split: `$16 Helper / $4 Scout` (80/20)
- Success criterion: the receipt shows the Rayan → Rythm Panchal → Runbo Li path, the outcome, and the split.

Scout onboarding and privacy for the v5 story: a Scout onboards once and connects contacts with consent. Those contacts stay private to the Scout and are never shown to the requester. OpenRouter ranks Helper candidates from the Scout's own contacts; in this scenario Runbo Li is ranked from Rythm Panchal's contacts. Grok may add public context, but it is not the source of the private contact graph.

Stand-in labeling for this scenario: if Rythm Panchal does not supply the vouch before the demo window closes, the vouch is an AI stand-in. If Runbo Li does not accept on a phone before the demo window closes, the acceptance is an AI stand-in. If both time out, name both in one sentence: “Both Rythm Panchal's vouch and Runbo Li's acceptance were AI stand-ins.”

Money language for this scenario: say “Stripe in test mode — test card, no real money” whenever the reward appears. Even when a rehearsal build records the split in a local test ledger, do not present it as a real payout. With `STRIPE_SECRET_KEY` (sk_test_) in `agent/.env`, the receipt shows the Stripe test PaymentIntent id; without it, or if Stripe errors, the run falls back to the simulated ledger.

Tell judges when a participant is pre-arranged: “We pre-arranged willing participants for a live room demo, but the routing, link acceptance, check-in, and receipt are happening live. If either person does not answer in the demo window, the answer is labeled AI stand-in.”

## Stage setup — 30 minutes before judging

- [ ] Start the agent and web UI with the commands above, then `cd agent && npm run demo:reset` for a clean state.
- [ ] Open requester home in the primary browser window; zoom so text is readable from 2 meters.
- [ ] Open health-check or hidden evidence view on Jimmy's device.
- [ ] Scout phone on home screen with messages/share channel ready if a human vouch is expected.
- [ ] Helper phone on home screen, not already on the accept page.
- [ ] Turn on Do Not Disturb without blocking the demo share channel.
- [ ] Confirm system clock and expiry window are correct.
- [ ] Clear old quests/receipts that could confuse the demo.
- [ ] Confirm only Stripe test-mode keys and test-card language are present; no live payment path is enabled.
- [ ] Rehearse the human/AI stand-in disclosure lines for all four combinations: both human, Scout stand-in only, Helper stand-in only, both stand-ins.

## Live run click path

1. Show requester home/create screen.
2. Enter or reveal the preset ask, location, duration, and reward.
3. Press the one primary action.
4. Narrate the state as created, then scouting.
5. Show the structured quest and Scout shortlist.
6. Select/confirm Rythm Panchal as Scout; dispatch the route.
7. Show the vouch step. Say “AI stand-in” if the vouch was not supplied by Rythm Panchal.
8. Show Helper candidates ranked from Rythm Panchal's own contacts via OpenRouter; Runbo Li is the selected Helper.
9. Helper opens the zero-install link, reads referral/terms, and accepts, or the window expires and the acceptance is an AI stand-in. Say which one happened.
10. Complete the compressed CEO-introduction favor: one concrete reply, piece of advice, or next step Rayan can act on.
11. Requester opens QR/PIN check-in; Helper scans or enters PIN.
12. Requester and Helper both confirm completion.
13. Narrate vouched, accepted, checked in, completed.
14. Show route timeline, concrete outcome, and reward split.
15. Say exactly which steps were human, which were AI stand-ins, and that the reward was Stripe test mode with a test card and no real money.

## Fallbacks

### Wi-Fi drops before the run

1. Switch all devices to hotspot.
2. Re-open health-check URL on each device.
3. Reset the demo if tokens/expiry depended on the prior network/session.
4. If hotspot also fails, use the local/static fallback or honest recorded run while explicitly labeling it.

### Wi-Fi drops mid-run

- If the Helper link is already open, continue on-device if the page is loaded.
- A short drop heals itself: the requester and stage screens reconnect and pick up at the same step. A Helper who loses the page reopens the same link; the page remembers a yes that already went through and shows the PIN box.
- If server calls fail for good, switch devices to hotspot (steps above); the old run cannot follow you, so reset and run again.
- If the state cannot recover, show the actual pending state and use the backup line from `pitch.md`; do not mark completion manually unless the product has an intended manual recovery path.

### Scout vouch does not arrive

- Treat this as an expected demo branch when stand-in mode is enabled, not as a failure.
- When the AI stand-in vouch appears, say: “That vouch is an AI stand-in for Rythm Panchal; the signed route and later confirmations are still real product state.”
- Never describe a model-written vouch as Rythm Panchal's own words.

### Helper does not respond

- Let the configured `SIM_DELAY_MS` window expire; a non-instant human answer is normal.
- When the AI stand-in acceptance appears, say: “That acceptance is an AI stand-in for Runbo Li.”
- If no acceptance appears within 5 seconds after the window, show the pending state and use the backup line from `pitch.md`.
- Never fabricate an acceptance.

### Both participant steps time out

- Use the exact disclosure: “Both Rythm Panchal's vouch and Runbo Li's acceptance were AI stand-ins. The product labels AI stand-ins instead of hiding them; the routing, signed links, state transitions, and receipt are real.”
- Do not improvise wording that makes either line sound human-written.

### QR scanner or camera fails

- Use the PIN fallback immediately.
- If PIN entry fails, show the pending state; do not claim completion.

### Hosted AI/provider fails

- If the product supports manual Scout selection, say so and use it.
- Show that deterministic routing/check-in still works.
- If the AI stand-in lines are unavailable, say that the participant step did not complete rather than reading a canned line as if it arrived live.
- Do not hide the failure; judges reward a running product and honesty.

### Total service failure

- Use the prerecorded end-to-end run only after saying: “This is a recording of our last verified run because the live service is unreachable.”
- Keep the recording local.
- Then show whatever live static/state evidence is still available.

## 60-second reset between rehearsals

Target: one person can reset in under a minute.

1. `cd agent && npm run demo:reset` (works with the agent running).
2. The reset prints how many quests, events and ledger rows it cleared; the next run starts with none.
3. Only restart the agent if you changed `scenario.json` or the environment. The web server does not need a restart.
4. Hard-refresh requester UI; close extra tabs.
5. Clear Scout and Helper browsers/messages back to their home screens.
6. Confirm new signed links/tokens are generated, not reused expired ones.
7. Confirm the test-mode reward ledger is empty or reset for the new quest.
8. Confirm the preset ask and participants are correct.
9. Confirm the stand-in disclosure lines match the cast.
10. Run health-check: `curl http://LAN_IP:8787/health`.
11. Start the next rehearsal from the requester home screen.

## Rehearsal pass/fail gate

A rehearsal is green only when all are true:

- [ ] One-button dispatch worked without operator touching hidden admin state.
- [ ] The Scout vouch was either human or explicitly labeled AI stand-in.
- [ ] The Helper acceptance was either a real zero-install phone accept or explicitly labeled AI stand-in.
- [ ] PIN/QR check-in and both confirmations completed, or any rehearsal-only automation was disclosed honestly.
- [ ] Receipt showed the correct Rayan → Rythm Panchal → Runbo Li path and split.
- [ ] Stripe test mode, test card, and no real money were obvious.
- [ ] Pre-arranged participant disclosure was given.
- [ ] Reset completed in 60 seconds or less.
- [ ] Backup video/static fallback was present locally.
