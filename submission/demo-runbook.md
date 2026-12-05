# OneAway — stage demo runbook

Goal: prove the full trusted two-hop loop live inside the pitch's 105-second demo window (0:50–2:35). Never present a recorded, static, or simulated run as live. Preset contacts may prepare the scenario, but dispatch, vouch, acceptance, check-in, and confirmation must happen live.

## Current implementation references

Checked in this repository on Sat Dec 5:

- `agent/README.md`: **not present** on `fm/sq-agent-loop`; exact service commands are TODO.
- `web/`: **not present** on the checked branches; exact UI commands are TODO.
- `design/`: static prototype exists on `fm/sq-ticket-design` with `design/index.html`; it uses prior branding and fictional sample data, so it is a visual fallback only, not the final live demo.

When implementation branches land, replace every TODO command with the exact command from `agent/README.md` or `web/README.md` and test it from a clean shell.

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

Run these only after replacing TODOs with verified commands:

```sh
# TODO: exact install/bootstrap command from agent/README.md
# TODO: exact backend/service start command from agent/README.md
# TODO: exact web/UI install command from web/README.md or web/package documentation
# TODO: exact web/UI start command from web/README.md or web/package documentation
# TODO: exact seed/reset command for the demo scenario
# TODO: exact health-check command or URL
```

Static visual fallback if `design/` has landed locally:

```sh
# From the repository root, open the static prototype in a browser.
open design/index.html
```

Do not use the static prototype as the primary live proof; it has fictional sample content and no real backend state.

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

Use real people and update names before rehearsal. Do not use fictional sample contacts in the judged run.

- Requester: Rayan
- Demo operator/backup narrator: Jimmy
- Scout: `[[FILL: real first-degree Scout name]]`
- Helper: `[[FILL: real referred Helper name]]`
- Location: Stan HQ demo room / agreed nearby landmark
- Quest ask:

> Need someone who has shipped a consumer product to test my onboarding for five minutes at Stan HQ today. Reward is $20 CAD simulated.

- Duration: 5 minutes
- Reward: `$20 CAD simulated` unless real payment settlement is explicitly verified
- Split: `$16 Helper / $4 Scout` illustrative 80/20 split
- Success criterion: Helper gives at least one concrete piece of onboarding feedback
- Backup ask if the primary cannot be fulfilled in the room: `[[FILL: a real small favor that the confirmed Helper can complete on-site]]`

Tell judges when a participant is pre-arranged: “We pre-arranged willing participants for a live room demo, but the routing, link acceptance, check-in, and receipt are happening live.”

## Stage setup — 30 minutes before judging

- [ ] Run the reset/seed command.
- [ ] Start backend/service and web/UI using the verified TODO replacements.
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

1. Cancel/archive the prior demo quest or run the seed/reset command: `[[TODO: exact command]]`.
2. Confirm no duplicate active acceptance or pending settlement remains.
3. Restart service only if state is corrupted: `[[TODO: exact command]]`.
4. Hard-refresh requester UI; close extra tabs.
5. Clear Scout and Helper browsers/messages back to their home screens.
6. Confirm new signed links/tokens are generated, not reused expired ones.
7. Confirm sandbox reward ledger is empty or reset for the new quest.
8. Confirm the preset ask and participants are correct.
9. Run health-check: `[[TODO: exact URL/command]]`.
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
