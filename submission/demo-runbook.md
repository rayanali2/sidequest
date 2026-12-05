# OneAway — stage demo runbook

Goal: prove the full trusted two-hop loop live inside the pitch's 105-second demo window (0:50–2:35). Never present a recorded, static, or simulated run as live. Preset contacts may prepare the scenario, but dispatch, vouch, acceptance, check-in, and confirmation must happen live.

## Current implementation references

- `agent/README.md` and `agent/DEMO.md`: the agent service and the preset cast (Rayan → Nitya → Alicia Romero, edit `agent/demo/scenario.json`).
- `web/README.md`: the requester UI, Helper accept page, and receipt.
- Both run on Node 22.13 or newer. Neither needs a database server; the agent uses a SQLite file.

## Hardware checklist

- [ ] Presenter laptop, charged, with power adapter.
- [ ] Requester device: laptop or phone signed in and ready.
- [ ] Scout phone: real consenting participant, charged, notifications controlled.
- [ ] Helper phone: real consenting participant, charged, notifications controlled.
- [ ] Backup phone or laptop already signed in.
- [ ] Battery pack + cables.
- [ ] HDMI/USB-C adapter or whatever the room uses.
- [ ] Hotspot-capable phone with enough data.
- [ ] Offline/prerecorded honest backup video stored locally, not only in cloud storage.
- [ ] Printed or local note with emergency URLs, demo PIN procedure, and reset steps. Redact secrets.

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
PUBLIC_BASE_URL=http://LAN_IP:8787 SIM_DELAY_MS=15000 npm run demo
```

`SIM_DELAY_MS=15000` gives a real phone 15 seconds to open the Helper link and tap Accept before the model plays the Helper. After a phone accept the model still simulates the PIN check-in, so the run always ends at the receipt.

Terminal 2, web UI (production build, reachable from phones):

```sh
cd web
ONEAWAY_AGENT_URL=http://127.0.0.1:8787 npm run start -- --hostname 0.0.0.0
```

Requester screen: `http://LAN_IP:3000`. Helper link opened by the phone is the one shown in the run's "Helper invite" row (it already points at `http://LAN_IP:3000/helper?...&token=...`), so open the requester on the LAN origin, not on `localhost`.

Seed/reset: there is no separate seed step. The scenario is `agent/demo/scenario.json`; every press of **Run quest** creates a fresh quest. To wipe state, stop the agent and delete `agent/data/oneaway.sqlite`, then restart it.

Health check: `curl http://LAN_IP:8787/health` returns `{"ok":true}`. `curl http://LAN_IP:8787/metrics` lists per-quest timings. `agent/data/demo.log` records every stage that fell back to the recorded fixture (for example `reason=grok timed out after 8000ms`).

Rehearsal-only checks:

```sh
(cd agent && npm test)            # 20 tests
(cd agent && npm run dry-run)     # replay of the recorded fixture, every event marked replay
```

What falls back, and what the UI shows: if the agent is stopped or does not open the event stream within 3 seconds, the web UI plays its bundled sample run (same Nitya → Alicia Romero cast). If a live OpenRouter or Grok stage takes more than 8 seconds, the agent uses `agent/fixtures/discovery.json` or the scenario script and carries on. Say so honestly if asked; `GET /quests/:id` and `data/demo.log` show it.

Static visual fallback:

```sh
open design/index.html
```

Only if `design/` exists locally. Do not use it as the primary live proof; it has fictional sample content and no real backend state.

## Network checklist

- [ ] Confirm venue Wi-Fi name/password before rehearsal.
- [ ] Join presenter laptop, requester device, Scout phone, and Helper phone to the same correct network **or** confirm the production service is reachable from each device's own network.
- [ ] Disable VPNs/proxies that block local or hosted service traffic.
- [ ] Open the health-check URL on every device.
- [ ] Send one test Scout link and one test Helper link through the actual share channel.
- [ ] Confirm links open in mobile Safari/Chrome without install or unexpected login.
- [ ] Prepare hotspot as backup: `[[FILL: hotspot name]]` / password stored privately.
- [ ] If using SMS/provider messaging, confirm trial-recipient restrictions before relying on it.

## Preset live scenario

The scenario file is `agent/demo/scenario.json`. Its names are examples. Before judging, set them to the real, consenting people on stage and re-run `npm run record-demo` if you want the fallback fixture to match. Do not use fictional sample contacts in the judged run.

- Requester: Rayan
- Demo operator/backup narrator: Jimmy
- Scout (first degree): Nitya (example)
- Helper (second degree, from Nitya's own contacts): Alicia Romero (example VC; email on file)
- Quest ask: `I want an intro to a VC` (Toronto, this week)
- Reward: `$20 CAD` test reward. Every ledger row is marked simulated, and no card is charged.
- Split: `$16 Helper / $4 Scout` (80/20)
- Success criterion: the receipt shows the Rayan → Nitya → Alicia Romero path and the split.

Tell judges when a participant is pre-arranged: “We pre-arranged willing participants for a live room demo, but the routing, link acceptance, check-in, and receipt are happening live.”

## Stage setup — 30 minutes before judging

- [ ] Delete `agent/data/oneaway.sqlite` if you want a clean state, then start both services as above.
- [ ] Start the agent and web UI with the commands above.
- [ ] Open requester home in the primary browser window; zoom so text is readable from 2 meters.
- [ ] Open health-check or hidden evidence view on Jimmy's device.
- [ ] Scout phone on home screen with messages/share channel ready.
- [ ] Helper phone on home screen, not already on the accept page.
- [ ] Turn on Do Not Disturb without blocking the demo share channel.
- [ ] Confirm system clock and expiry window are correct.
- [ ] Clear old quests/receipts that could confuse the demo.
- [ ] Confirm no real money is enabled unless explicitly intended and tested.

## Live run click path

1. Show requester home/create screen.
2. Enter or reveal the preset ask, location, duration, and reward.
3. Press the one primary action.
4. Show structured quest and Scout shortlist.
5. Select/confirm `[SCOUT]`; dispatch link.
6. Scout opens link, adds one sentence vouch, forwards to `[HELPER]`.
7. Helper opens zero-install link, reads referral/terms, accepts.
8. Helper performs the small favor live or completes the compressed on-stage version.
9. Requester opens QR/PIN check-in; Helper scans or enters PIN.
10. Requester and Helper both confirm completion.
11. Show route timeline, concrete outcome, and reward split.
12. Say exactly what is live vs simulated.

## Fallbacks

### Wi-Fi drops before the run

1. Switch all devices to hotspot.
2. Re-open health-check URL on each device.
3. Reset the demo if tokens/expiry depended on the prior network/session.
4. If hotspot also fails, use the local/static fallback or honest recorded run while explicitly labeling it.

### Wi-Fi drops mid-run

- If Scout/Helper link is already open, continue on-device if the page is loaded.
- If server calls fail, switch devices to hotspot and retry once.
- If the state cannot recover, show the actual pending state and use the backup line from `pitch.md`; do not mark completion manually unless the product has an intended manual recovery path.

### Helper does not respond

- Wait no more than 15 seconds on stage.
- Use the backup line, then either trigger the pre-arranged alternate Helper or show the bounded reroute/expiry state.
- Never fabricate an acceptance.

### QR scanner or camera fails

- Use the PIN fallback immediately.
- If PIN entry fails, show the pending state; do not claim completion.

### Hosted AI/provider fails

- If the product supports manual Scout selection, say so and use it.
- Show that deterministic routing/check-in still works.
- Do not hide the failure; judges reward a running product and honesty.

### Total service failure

- Use the prerecorded end-to-end run only after saying: “This is a recording of our last verified run because the live service is unreachable.”
- Keep the recording local.
- Then show whatever live static/state evidence is still available.

## 60-second reset between rehearsals

Target: one person can reset in under a minute.

1. Stop the agent (Ctrl-C in terminal 1) and delete `agent/data/oneaway.sqlite`.
2. Confirm no duplicate active acceptance or pending settlement remains.
3. Start the agent again with the Terminal 1 command. The web server does not need a restart.
4. Hard-refresh requester UI; close extra tabs.
5. Clear Scout and Helper browsers/messages back to their home screens.
6. Confirm new signed links/tokens are generated, not reused expired ones.
7. Confirm sandbox reward ledger is empty or reset for the new quest.
8. Confirm the preset ask and participants are correct.
9. Run health-check: `curl http://LAN_IP:8787/health`.
10. Start the next rehearsal from the requester home screen.

## Rehearsal pass/fail gate

A rehearsal is green only when all are true:

- [ ] One-button dispatch worked without operator touching hidden admin state.
- [ ] Scout and Helper used their own phones.
- [ ] Helper accepted without install.
- [ ] PIN/QR check-in and both confirmations completed.
- [ ] Receipt showed the correct path and split.
- [ ] Live vs simulated status was obvious.
- [ ] Reset completed in 60 seconds or less.
- [ ] Backup video/static fallback was present locally.
