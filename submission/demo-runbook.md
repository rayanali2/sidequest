# OneAway — stage demo runbook

## Table-side: web first, then the deployed three-phone flow

This is the current show order. The older local three-simulator and closer procedures below are backups.
The opening web flow uses the local agent demo; disclose that its participant responses are simulated.
The second segment uses the deployed Django API and normal signed-in accounts; Jimmy operates Adarsh's
phone, and the judge operates the Helper page. Explain that the cast is pre-arranged and that payments
use Stripe test mode. Do not claim a transfer occurred unless its status confirms it.

### Before the table

1. Jimmy deploys the merged commit with `make deploy REF=origin/main` from his authorized checkout,
   then runs `make deploy-labels LABELS=off`. That writes `/etc/oneaway/demo.env` and restarts both
   services, and it survives later deploys. `LABELS=on` brings the wording back. Put
   `DEMO_REQUESTER_SUB` and `DEMO_SCOUT_SUB` only in the VM's private `/etc/oneaway/secret.env`,
   as the Supabase subject IDs of two dedicated accounts. Deploy does not overwrite `secret.env`.
   Never put those values in git or terminal output.
2. Sign in once with each dedicated account so Django creates its user. On the VM, run the reset below.
   It seeds the friendship, routing consent and Scout contacts, and clears only that Requester's test
   quests. It refuses an outstanding reward hold; resolve the hold before retrying. Do not use accounts
   containing real quests or contacts. Configure Stripe's test card and payouts in the server environment,
   and rehearse the claim flow before promising a payout.
3. On the demo Mac, put the public Supabase URL and anon key in `ios/Config/Local.xcconfig` (see its
   example). These are the same project as the server. Start the normal local agent and web demo described
   below; then run `STAGE_MODE=live make stage-demo-ios` in another terminal. Sign Rayan into the iOS
   app normally. On Adarsh's simulator sign in to the team-controlled email inbox and open the Scout link.
   Keep the terminal visible for the Helper QR. The simulator pasteboard supplies the link only after the
   Scout presses Copy; the QR points directly to the deployed HTTPS web server. No tunnel is needed.
4. Rehearse on the actual judge phone, including check-in and claim. Confirm the deployed web and API are
   reachable on the venue network. Keep the phone charged, camera ready, and Auto-Lock disabled.

Jimmy's reset command, run over SSH on the VM (it uses the service's environment files without printing them):

```sh
sudo systemd-run --wait --pipe --collect -p User=oneaway -p Group=oneaway \
  -p WorkingDirectory=/opt/oneaway/app/backend \
  -p EnvironmentFile=/etc/oneaway/backend.env -p EnvironmentFile=/etc/oneaway/secret.env \
  -p EnvironmentFile=-/etc/oneaway/stripe.env \
  /opt/oneaway/app/backend/.venv/bin/python manage.py reset_live_demo
```

### At the table

1. Present the full local web flow first: ask for an intro to a CEO, show the face-field route, stage QR,
   green yes travelling home and receipt. Identify this as the simulated web demonstration.
2. Switch to the two simulators. Rayan enters the same ask in the deployed iOS app, chooses the reward,
   starts and holds it. Jimmy opens Adarsh's incoming Scout link, selects Runbo, enters the vouch, taps
   Vouch and **Copy the link**. This performs the actual Scout API actions. The terminal displays the QR.
3. The judge scans the QR with the real phone, reads the page and taps **Yes, I'll help**. Rayan displays
   the check-in code; the judge enters it. Both sides confirm the outcome. The judge can start the reward
   claim on the phone; show the actual resulting status and receipt.
4. Between runs Jimmy executes the reset command and the team opens a fresh Scout link. Never reuse the
   prior QR. If the inbox delivery fails, use the product's Scout copy/share link; if the QR fails, share
   the copied Helper link with the phone. If a step fails, show its actual state rather than claiming success.


Goal: prove the trusted two-hop loop inside the pitch's 105-second demo window (0:50–2:35) without hiding what is live, recorded, simulated, or AI-answered. Never present a recorded, static, or test run as live.

The demo screens carry no AI, simulated or test-money labels (#72). The honesty is spoken and written instead: the operator says which steps were people and which were AI stand-ins (see "Say it out loud"), and the Devpost text states Stripe test mode. A stand-in is still an **AI stand-in** when you name it.

Use the v5 quest-state names in stage narration: **created, scouting, vouched, accepted, checked in, completed**.

## Judge demo: the judge holds one phone and is both the Scout and the Helper

Everything is on the deployed server (https://34-122-232-9.sslip.io), so the judge's phone needs only the internet: no app, no sign-in. You are the Requester, in the iOS app on a simulator (demo wording off).

**Once, before judging:** sign in to the app with your account (the "OneAway Prod" simulator, or `make judge-demo` below opens it), then `make judge-demo-reset REQUESTER=<that email>`. It makes Adarsh your Scout (a test person who never signs in), with Runbo Li in his contacts, and marks your account as test data. `make deploy-labels LABELS=off` should already be set.

**The run (`make judge-demo`):**

1. You: **New quest**, `I want an intro to a CEO`, Cash, an amount (the split shows), **Find my person**, hold it.
2. You: when Adarsh is picked, **Send Adarsh their link**, then **Copy**. The laptop shows the Scout link as a QR (terminal and a browser window).
3. Judge: scan it. Runbo is picked from Adarsh's contacts; one line of vouch, **Vouch**, **Copy the link**, then **Helper link**.
4. Judge, now Runbo: **Yes, I'll help**.
5. You: **Show check-in code**; the judge types the PIN and **Check in**. **It happened** on both; then your **Receipt**.

**Between runs:** Ctrl-C, `make judge-demo-reset REQUESTER=<email>`, `make judge-demo`. If a quest still holds a reward, cancel it in the app first (that releases the hold); the reset says so. Adarsh's and Runbo's emails also go to `STAGE_SCOUT_EMAIL` / `STAGE_HELPER_EMAIL` from `.env` as a backup.

## Stage plan: the real two-hop, then "you are one away" (judging at a table)

One laptop, one real iPhone, a judge across the table. Adarsh and Runbo are not in the room.

1. **Real two-hop** (`make stage-demo`, Jimmy's #95): Rayan in the iOS app, Adarsh and Runbo on two more simulators. Jimmy taps their phones. Django stack.
2. **Closer** (agent stack, `/meet`, #94): the judge is added by name, Rayan asks for that kind of person, the route lands on the judge, and the judge says yes on the real iPhone.
3. **Close on Stripe**: the closer's test payment and the two test transfers in the dashboard.

> `make stage-demo` (#95) is on main. If it will not run on the demo laptop (no iPhone 17e simulator is the usual cause), treat the closer as the whole demo.

### The laptop

Use the one laptop that has all of these. Run the preflight on each candidate; the first that passes is the demo laptop.

```sh
# from the repo root; prints counts and names, never a key
command -v cloudflared uv node npm
xcrun simctl list devices available | grep -E "iPhone (17e|17|Air) \("    # three lines (without the "\(" it also matches 17 Pro)
ls /Applications/Xcode.app/Contents/Applications/DeviceHub.app
grep -cE '^(OPENROUTER_API_KEY|EXA_API_KEY|BRAVE_SEARCH_API_KEY)=.+' .env  # 2 or 3 (live ranking in part 1)
grep -cE '^OPENROUTER_API_KEY=.+' agent/.env                               # 1
grep -cE '^STRIPE_SECRET_KEY=sk_test_' agent/.env                          # 1 (the dashboard close)
```

Why this one: the keys make the ranking live and the Stripe payment real, Xcode gives the three phones, and cloudflared is how a phone on its own data reaches the laptop. Checked 2026-12-05 on the machine this plan was prepared on, and again on main `09f7679` on a second laptop (Xcode, iPhone 17 and iPhone Air simulators): no `cloudflared`, no `.env` files, no iPhone 17e simulator, no DeviceHub on either. Neither is the demo laptop. Without the 17e, `make stage-demo` still runs: Adarsh and Runbo get their inboxes on the 17 and the Air, and it prints "THE APP DIDN'T BUILD" for Rayan. Without `cloudflared` the QR needs the room's Wi-Fi (fallback 2 below); without the keys part 1 still runs on rules and the closer still runs, with no dashboard to close on.

### Start (about 4 minutes, once, on the demo laptop)

Ports: the agent stack takes **8787** and **3000** and the tunnel points at 3000. `make stage-demo` takes free random ports on 127.0.0.1, so it cannot clash; start the agent stack first anyway. Checked 2026-12-05 and again on main `09f7679`: both ran together, `npm run e2e:stage` 15/15 beside a live agent stack. One `next build` serves both stacks, but rebuild after every pull (a stale build failed the closer's checks).

```sh
(cd web && npm ci && npm run build)  &&  (cd agent && npm ci)

# terminal 1: tunnel; copy the https://….trycloudflare.com address it prints
cloudflared tunnel --url http://localhost:3000

# terminal 2: agent, simulated, 30 s for the iPhone to say yes
cd agent && SIM_DELAY_MS=30000 npm run demo

# terminal 3: web for the agent stack (the address from terminal 1, a code only you know)
cd web && ONEAWAY_AGENT_URL=http://127.0.0.1:8787 ONEAWAY_OPERATOR_CODE=<code> \
  ONEAWAY_PUBLIC_ORIGIN=https://<tunnel>.trycloudflare.com npm run start -- --hostname 0.0.0.0

# terminal 4: part 1, then arrange the three simulators left to right
make stage-demo            # STAGE_AI=rules make stage-demo for no model
```

Windows: three simulators on one Space; Chrome on a second Space with the requester at `http://localhost:3000` (never the tunnel address: the laptop's own pages stay off it), a tab on `/stage/<id>` later, and the Stripe dashboard (test mode, signed in) in another tab. Jimmy's phone has `https://<tunnel>/meet?code=<code>` open. The real iPhone: Auto-Lock Never, camera ready, on any network with internet.

### Script (about 5 minutes)

| Time | Who | What |
|---:|---|---|
| 0:00 | Rayan | Judge sits. "First name, and what do you do?" Jimmy adds them on `/meet`: name, role, one line he means. Do not say why. |
| 0:20 | Rayan | One line of story: the person you need is one away. |
| 0:40 | Rayan | **Part 1.** Simulators up. In the app: New quest, `I want an intro to a CEO`, Cash, 100 (the split shows), Find my person, Hold $100.00 CAD. |
| 1:10 | Jimmy | Adarsh's phone: his email, Open Scout link, Runbo is picked from his own contacts, one line, Vouch, Send it for me. |
| 1:50 | Jimmy | Runbo's phone: his text, Open Helper link, Yes, I'll help. Rayan: Show check-in code; Jimmy types it on Runbo's page, Check in. |
| 2:40 | Rayan | Receipt: Rayan, Adarsh, Runbo, his words, the split. Say the disclosure below. |
| 3:00 | Rayan | **Closer.** Switch to Chrome. "Now someone who is actually here." Press Start on exactly the kind of person the judge is (their role, in the words Jimmy typed). |
| 3:15 | Rayan | The route lands: Rayan, Jimmy Chung, the judge by name, Jimmy's line as the vouch. The QR comes up (about 30 s after Start in the rehearsal, with no keys). |
| 3:40 | Judge | Scans the QR with the iPhone, taps yes. Their phone floods green. |
| 4:00 | Rayan | Reads the PIN off the screen; the judge types it, Check in. Receipt with their name and the 80/20 split. |
| 4:30 | Rayan | **Stripe.** Dashboard, test mode: the $20.00 CAD payment (2000 cents), then the two transfers ($16.00 and $4.00). |
| 5:00 | Rayan | One line close; hand the iPhone back. |

**Say out loud**
- After part 1: "Adarsh and Runbo are not here. Jimmy played their phones. The ranking agent, the texts, the links, the PIN and the split were the product; the money is Stripe test money, local to this laptop."
- After the closer: "That yes was a real person on a real phone. Jimmy's line was Jimmy's. The payment is a Stripe test payment: test card, no real money."
- Nothing answers for the judge. If they do not tap, say so and use a fallback; never say it completed.

### Between runs (about 1 minute)

```sh
# part 1: Ctrl-C terminal 4, then again for a clean database
make stage-demo
# closer: clears quests, events, ledger and everyone added on /meet
(cd agent && npm run demo:reset)
```

Refresh Chrome. Re-open the simulators' inboxes by re-running `make stage-demo`. The meet code and the tunnel address stay as they are. Start the closer's judge on a fresh `/meet` add each time.

### If it goes wrong (in this order)

1. **Model slow or down.** Do nothing: each AI step falls back to its rule on its own. To force it, restart part 1 with `STAGE_AI=rules`.
2. **The iPhone cannot open the QR (tunnel dead, or the page will not load).** Restart `cloudflared`, restart terminal 3 with the new address, `npm run demo:reset`, add the judge again (30 s). If the tunnel will not come back: join the laptop and the iPhone to one network (the room's, or a third phone's hotspot), restart terminal 3 without `ONEAWAY_PUBLIC_ORIGIN`, and open the requester on `http://<LAN_IP>:3000` (`ipconfig getifaddr en0`).
3. **The camera will not scan.** The phone icon in the masthead is the Helper link: open it, copy the address and send it to the iPhone by AirDrop or Messages.
4. **No iPhone at all.** Open the same link in a second Chrome window and let the judge tap yes on the laptop. Say it was the laptop.
5. **Part 1 will not run (app build, simulators, Django).** Skip it. Open with the closer; the agent stack stands alone. Do not run the old CEO preset as if it were this.
6. **The judge does not tap.** Wait out the room, say it plainly, then run a second, willing person. No stand-in answers for a person from the room.
7. **Stripe dashboard will not load or has no transfers.** Show the receipt and say what it shows: "PaymentIntent confirmed; split recorded; no transfers this run" if that is true.
8. **Everything is down.** The local recording, introduced as a recording.

### 10-minute rehearsal (before the room opens)

- [ ] 0:00 Preflight above passes. Charger in. Do Not Disturb on. `git pull`, then `(cd web && npm run build)`.
- [ ] 1:00 Terminals 1 to 3 up. `curl -s http://127.0.0.1:8787/health` says `simulated`. Tunnel address in terminal 3.
- [ ] 2:00 `make stage-demo` (the first run builds Rayan's app: a minute). Three simulators placed. `.env` ranking live: the app's find step takes about 8 s.
- [ ] 3:00 Part 1 once, all nine taps. Receipt shows Adarsh's line and the split. Ctrl-C and start it again for a clean database.
- [ ] 6:00 Closer once with Jimmy as the judge: add on `/meet`, ask, scan with the real iPhone, tap yes, PIN, receipt with the name. The QR opens on cellular too.
- [ ] 8:00 Stripe dashboard shows the test payment and both transfers.
- [ ] 9:00 `npm run demo:reset`, `make stage-demo` fresh, Auto-Lock Never, Chrome on the requester, dashboard tab open, recording on this laptop. Done.

The whole closer is also automated headless: `cd web && npm run smoke:meet` (32 checks, about 2 minutes, no keys, on its own ports, a 390 px phone for the judge). Run it after any pull.

The rest of this runbook is the agent stack in detail.

## Choose the run mode

| Mode | When to use it | What is real | What must be disclosed |
|---|---|---|---|
| `agent/`, `DEMO_MODE=simulated` (default) | The stage demo. A phone that scans the QR and taps yes becomes the Helper; with no phone the run still reaches the receipt | Agent loop, face routing, signed invite structure, event stream, receipt; with a phone, its yes and PIN check-in | The Scout vouch is an AI stand-in. With no phone the Helper's yes and check-in are too. Say so out loud |
| `agent/`, `DEMO_MODE=human` | Real Helper phone and nothing else: no stand-in ever answers for the Helper | Helper phone accept and PIN check-in; nothing completes by itself | The agent stack has no Scout page, so the Scout vouch is an AI stand-in. Say so out loud |
| Django stack, `ONEAWAY_BACKEND=django` | Both-human run when the backend is rehearsed and Jimmy approves it | Scout page `/s/<token>`, Helper page `/h/<token>`, QR page `/c/<code>`, PIN, both confirmations | Uses dev auth/fixtures unless a real Supabase sign-in and production configuration are provided |
| Bundled web fallback | Only when the agent cannot be reached | Visual continuity of the same cast | It is a recorded/bundled run, not live product state |

The demo runs on the agent stack (`agent/` + `web/` with `ONEAWAY_BACKEND=agent`). The Django stack is the backup. Default for the stage is `agent/` in simulated mode with a phone ready to take over (below). Use human mode when nothing may answer for the Helper, after the phone, network, and reset checks below pass.

## Current implementation references

- `agent/README.md` and `agent/DEMO.md`: the verified stage service and its cast (edit `agent/demo/scenario.json`). `agent/demo/presets.json` holds the four preset asks and the route each takes (table below).
- `web/README.md`: type-or-voice requester UI, field-of-faces run, Helper accept page, receipt, stage view, loop view, Django Scout/Helper/QR pages.
- `submission/test-evidence.md`: the authoritative evidence and known risks. Keep every stage claim consistent with it.
- Both `agent/` and `web/` run on Node 22.13 or newer. Neither needs a database server; the agent uses a SQLite file.
- Local agent data and fallback logs are not in git. `agent/data/demo.log` can be inspected on the demo laptop but cannot be used as a repository artifact.

## Hardware checklist

- [ ] Presenter laptop, charged, with power adapter.
- [ ] Requester device: laptop or phone signed in and ready.
- [ ] Scout phone: required for a both-human Django run; optional in agent mode because that stack has no Scout page.
- [ ] Helper phone: strongly prefer a real phone accept for the judged run.
- [ ] Backup phone or laptop already signed in.
- [ ] Battery pack + cables.
- [ ] HDMI/USB-C adapter or whatever the room uses.
- [ ] Hotspot-capable phone with enough data.
- [ ] Offline/prerecorded honest backup video stored locally, not only in cloud storage.
- [ ] Printed or local note with emergency URLs, demo PIN procedure, stand-in disclosure lines, and reset steps. Redact secrets.

## Software/service start: stable agent path

Find the laptop's LAN address first (`ipconfig getifaddr en0`, called `LAN_IP` below). Use the hotspot's address if the venue Wi-Fi blocks device-to-device traffic. `OPENROUTER_API_KEY` comes from the shell environment. Never write it into a file in the repo. The `grok` CLI must already be logged in if live Grok discovery is wanted.

One-time install, from the repository root:

```sh
(cd agent && npm install)
(cd web && npm install && npm run build)
```

Terminal 1, agent in **simulated rehearsal mode**:

```sh
cd agent
export OPENROUTER_API_KEY=...   # from your password manager, not from git
SIM_DELAY_MS=30000 npm run demo
```

`SIM_DELAY_MS=30000` is the window a real phone has to scan the QR and tap yes before the AI stand-in answers for the Helper. A phone that takes over is the Helper from then on: see "Phone Helper takeover" below. `npm run demo` auto-detects the laptop LAN IPv4 address, prints the agent origin it is using, and plays one warm-up run at boot; clear the warm-up with `npm run demo:reset` before a rehearsal. `PUBLIC_BASE_URL` matters for `npm start`, but the demo command currently derives the origin itself.

Terminal 1 alternative, agent in **human real-run mode**:

```sh
cd agent
export OPENROUTER_API_KEY=...   # optional; recorded fallbacks are used without it
DEMO_MODE=human HUMAN_TIMEOUT_MS=600000 npm run demo
```

In human mode `SIM_DELAY_MS` and `SIM_CHECKIN_MS` are ignored. The requester screen reads **Live run**, shows the 6-digit PIN large once the phone has accepted, and never substitutes the bundled run. The Helper page grows a PIN box after **Yes, I'll help**. If nobody answers inside `HUMAN_TIMEOUT_MS`, the quest ends as **EXPIRED**. The Scout vouch is still model-drafted in agent mode, so say it is an AI stand-in; human mode makes the Helper accept and PIN check-in real.

Terminal 2, web UI (production build, reachable from phones):

```sh
cd web
ONEAWAY_AGENT_URL=http://127.0.0.1:8787 npm run start -- --hostname 0.0.0.0
```

Requester screen: `http://LAN_IP:3000`. Open it on the LAN origin, not `localhost`; on `localhost` the QR is hidden.

### What the operator should see

1. The entry is one large input with four preset asks under it (CEO, Designer, Video, Pastry chef). Type the ask, tap a preset, or press the mic and speak it where the browser supports the Web Speech API. The mic is hidden where unsupported; typing is always the fallback. Test voice on the exact browser and LAN origin before relying on it.
2. After Start, the screen becomes a field of faces. Candidates light up and fall away as real stream events arrive; the chosen Scout locks in, the route travels into their network, and the Helper comes into focus.
3. The phone icon in the header is the Helper link. While the invite waits, the QR points to the same zero-install Helper page. When a live lookup finds something about the Helper, one line and its source show under "Asking Runbo." (`web/lib/found.ts`). A recorded lookup shows nothing.
4. The screen icon opens `/stage/<questId>` for a room-sized second screen. It shows the same Helper QR while the Helper has not answered, so the room can scan from the projector.
5. The loop icon, or pressing **L**, opens the agent loop overlay. For a second screen open `/loop/<questId>` directly; it shows the plan → act → observe cells with real tools, timings, and live/recorded marks.
6. The receipt shows the route, total, and split. Stripe charge and transfer ids appear only when a PaymentIntent or Transfers actually happened.
7. Sound. The masthead's speaker icon has three states: tones (the default: tick while it searches, lock, resolve, a yes, a split), tones plus the agent's voice, and off. Nothing sounds until the first tap or key press on the page; typing the ask or pressing Start counts. The voice is off by default so it never talks over the presenter. Set the state before the show and check the room's speakers once. On the Helper's phone a yes floods the screen green and buzzes where the phone allows.

Seed/reset: there is no separate seed step. The scenario is `agent/demo/scenario.json`; every Enter on the ask creates a fresh quest. Between rehearsals run `cd agent && npm run demo:reset`: it clears every quest, event and ledger row and the fallback log, on the running agent or directly on the file. The web server does not need a restart.

Health check: `curl http://LAN_IP:8787/health` returns `{"ok":true,"mode":"simulated"}` or `"human"`. `curl http://LAN_IP:8787/metrics` lists per-quest timings and model/tool call latency. `agent/data/demo.log` records every stage that fell back to the recorded fixture; it is local evidence only and is not committed.

### Phone Helper takeover (simulated mode)

The Scout stays an **AI stand-in** (say so out loud). The Helper is **a person on a phone** if one answers; otherwise the Helper is also an AI stand-in. Nothing on the screens says which: the operator does.

1. Open the requester screen and `/stage/<questId>` on the **LAN address** (not `localhost`): the QR only shows on an origin a phone can reach. Both show the same Helper QR while the Helper has not answered.
2. A person scans it, opens the page and taps **Yes, I'll help** inside the `SIM_DELAY_MS` window. A phone that has only opened the page gets `SIM_OPEN_GRACE_MS` more (default 20 s), so someone mid-tap is not overtaken.
3. No stand-in accepts or checks in for the Helper. The requester screen shows the 6-digit PIN large; read it out, the person types it on the phone and taps **Check in**. The receipt and the Stripe flow follow as normal, with nothing automated on the Helper's side.
4. If nobody scans, nothing changes: the stand-in accepts after `SIM_DELAY_MS`, checks in. Say out loud that it was an AI stand-in (see "Helper does not respond").
5. If a phone says yes and then never checks in, the quest expires after `HUMAN_TIMEOUT_MS` (default 30 min). Run `npm run demo:reset` and start again; no stand-in completes it for them.

Rehearse it with `cd web && npm run smoke:takeover` (phone takeover and no-takeover, simulated mode, no keys).

### A judge's own phone: the public QR

A phone on its own data cannot reach the laptop's LAN address. Give the QR a public one (only the Helper page needs it; keep the requester and stage screens on the laptop's own address):

1. `cloudflared tunnel --url http://localhost:3000` (no account). Copy the `https://….trycloudflare.com` address it prints.
2. Start web with it: `ONEAWAY_PUBLIC_ORIGIN=https://….trycloudflare.com npm run start -- --hostname 0.0.0.0`.
3. Open the requester on `http://localhost:3000` and `/stage/<id>`. Both show the QR, which encodes the tunnel address. The tunnel exposes the whole web server, so share the address only through the QR.

Unset, nothing changes.

### "You are one away": a person from the room

Set `ONEAWAY_OPERATOR_CODE=<a code>` when starting web. At the top of the pitch ask a judge for their first name and what they do. On a phone, open `/meet?code=<code>` and add them in ten seconds: name, what they do, one line from Jimmy (that line is the vouch, word for word). Fifty seconds later ask for exactly that kind of person. The route is Rayan, Jimmy Chung, the judge by name; nothing answers for them, so the judge scans the QR, taps yes, and the PIN follows. Remove them from the same page, or `npm run demo:reset` removes everyone added. Rehearse with `cd web && npm run smoke:meet`.

## Stage script (agent stack)

Start the agent with `SIM_DELAY_MS=30000 npm run demo` and the web build as above, `npm run demo:reset`, and open the requester on the LAN address. The second screen shows `/stage/<questId>` once the quest id exists (the screen icon in the masthead opens it).

**The four preset asks.** Tap the chip under the input, or type or say the ask word for word (case and punctuation do not matter). The live model ranks first; if it is slow or down, recorded scores give the same route. Checked 2026-12-05 on `912e1a2`, no model keys, so these are the recorded scores: each Helper was named about 0.9 s after Start.

| Chip | Ask | Route |
|---|---|---|
| CEO | I want an intro to a CEO | Rayan → Adarsh → Runbo Li |
| Designer | I need a designer to look at my landing page | Rayan → Jimmy Chung → Sammy |
| Video | I need someone to film a short product video | Rayan → Adarsh → Nitya |
| Pastry chef | I need a pastry chef for my wedding | nobody, see below |

The cast also holds Jay (angel investor, Adarsh's network) and Jack (software engineer, Jimmy's). Those two have no preset: an ask for them is ranked by the live model, and only the four presets have recorded scores to fall back on.

**One ask, start to finish (the CEO run).**

1. Press a key or tap once before the ask, so sound can start (tones are the default).
2. Tap CEO. The crowd narrows to Adarsh, then Runbo Li. "Asking Runbo." appears with a QR at the bottom right. If a live lookup found something about Runbo, one line and its source sit under the headline.
3. Put `/stage/<questId>` on the second screen. The QR is on it too. A person in the room scans it, taps **Yes, I'll help** within `SIM_DELAY_MS`, and the phone floods green. A phone that has only opened the page gets 20 s more (`SIM_OPEN_GRACE_MS`).
4. The requester screen shows the PIN. Read it out; the person types it and taps **Check in**.
5. "Runbo said yes." with $4.00 and $16.00 under the faces, then **Receipt**.

**No phone.** If nobody scans, the stand-in answers after `SIM_DELAY_MS` and checks in, and the run reaches the receipt by itself. Say that it was a stand-in.

**The no-match ask.** Tap Pastry chef. The screen ends on "Nobody one away yet." and sends no invite. This is the honest answer for an ask nobody in the cast fits: use it to show the product does not invent a Helper. `npm run smoke` checks it ends within 10 s; with no model keys it took 129 ms. A live model adds its own ranking time.

**Sound.** Tones are on by default; the voice is off so it does not talk over you. The speaker icon cycles tones, tones and voice, and off. Rooms with a presenter talking: leave it on tones or turn it off. If the browser will not make a sound, the run is unchanged.

**Say it out loud.** The screens do not label the cast, so say it once, in the beat after the yes: Adarsh's vouch was an AI stand-in; Runbo's yes was a person on a phone (or a stand-in, if nobody scanned); the reward is in Stripe test mode and no real money moves. If asked, the same facts are in `test-evidence.md`.

## iOS stage: the three screens after the web demo

The web demo plays first (the agent stack above: the CEO preset on the laptop). Then the room sees the same ask as three real phones: **simulator 1** is Rayan's iOS app (the Requester), **simulator 2** is Adarsh's phone (the Scout, a software engineer at Magic Hour), and **a real iPhone** in a person's hand is Runbo (the Helper, CEO of Magic Hour). The launcher reads the three names from the seeded database, not from a list in the code, and prints them in its summary; if the seed has not been switched to this cast yet it prints the seed's names, and the steps are the same. This extends Jimmy's `make stage-demo` (#95, with #98's iMessage-style texts and the 5-minute check-in code); that command and its behavior are unchanged.

```sh
make stage-demo-ios        # STAGE_AI=rules for no model; the first run builds the app (a minute)
```

What it does that `make stage-demo` does not: Runbo has **no simulator**. A text cannot reach a real phone without Twilio, so the laptop opens a window with Runbo's name and a QR. It waits until the Scout sends, then shows Runbo's link as a QR on an address the phone can open, and prints the same QR in the terminal. Everything else (Django on 127.0.0.1, Stripe stand-in, labels off, the Scout's inbox on a simulator) is the stage demo.

**Where the phone reaches the laptop** (the summary prints which one it chose):

| Order | Address | When |
|---|---|---|
| 1 | `STAGE_PUBLIC_ORIGIN=https://….trycloudflare.com` | You started the tunnel yourself, pointing at the web port the summary prints |
| 2 | A `cloudflared` tunnel the launcher starts | `cloudflared` is installed (the phone can be on cellular) |
| 3 | The laptop's Wi-Fi address | No tunnel: the phone must be on the same Wi-Fi, and the network must let devices talk to each other (hotel and venue Wi-Fi often do not: use a hotspot) |

`STAGE_TUNNEL=off` skips 2 even when `cloudflared` is installed.

### Before (once)

- [ ] `xcrun simctl list devices available | grep -E "iPhone (17e|17|Air) \("`: the launcher puts the app on the iPhone 17e and the Scout on the iPhone 17; with no 17e it takes the next iPhone and says so.
- [ ] `command -v cloudflared`, or the real iPhone on the laptop's Wi-Fi. Open `http://<the address in the summary>/` on the phone once to be sure it loads.
- [ ] Real iPhone: Auto-Lock Never, Do Not Disturb, camera works.
- [ ] `(cd web && npm run build)` after every pull: a stale build fails.
- [ ] Both simulators placed side by side, QR window on the laptop where the room can see it.

### The steps

| # | Who | Do | The room sees |
|---|---|---|---|
| 0 | Presenter | The web demo has just played. Switch to the two simulators | |
| Setup | Adarsh (simulator 2) | **Your OneAway setup**: his contacts, "Let Rayan's quests come to me" on, payouts connected, then Safari's back arrow | Why he can be asked |
| 1 | Rayan (simulator 1) | **New quest**, `I want an intro to a CEO`, **Cash**, `100`, **Find my person**, **Hold $100.00 CAD** | The split, then the hold |
| 2 | Adarsh | His email arrives in his inbox: **Open Scout link**, one line, **Vouch**, **Send it for me** | His words; Runbo picked from his own contacts |
| 3 | Runbo (real phone) | The laptop's QR window turns from "Waiting for the text" to the QR. Scan it with the camera, **Yes, I'll help** | The link arrives the way a text would; Rayan's timeline moves |
| 4 | Rayan, then Runbo | **Show check-in code**; Runbo types the PIN on the phone, **Check in** (the code lasts 5 minutes) | They met |
| 5 | Both | **It happened** in the app and on the phone: **Thank you.** | Completed |
| 6 | Rayan | **Receipt** | Rayan, Adarsh, Runbo, Adarsh's words, the 80/20 split |

Do not tap **Not now** or **Cancel quest**. Runbo does not tap **Claim your reward** on the real phone: Stripe's stand-in lives at 127.0.0.1 on the laptop, which the phone cannot reach, and the page only leaves for Stripe's own domain or localhost. Runbo's share stays unclaimed; the receipt shows the split. Say that in the beat after.

**Say out loud.** "That was a real phone in a real hand. The other two are simulators on this laptop, and the ranking agent, the link, the PIN and the 80/20 split are the product. The money is Stripe test money." The screens carry no test-money labels, so the honesty is spoken.

**Between runs.** Ctrl-C, then `make stage-demo-ios` again for a clean database. The tunnel address changes each time, so the QR is always the new one.

### If it goes wrong

1. **The QR window stays on "Waiting for the text".** Adarsh has not sent yet, or sent from an old run. Check `http://127.0.0.1:<outbox port>/outbox` (printed in the summary) for a message to Runbo.
2. **The phone cannot open the link.** Wi-Fi mode: join the phone to the laptop's network, or a hotspot, and restart. Tunnel mode: restart `make stage-demo-ios` for a new address. Last resort: type the printed link into the phone's browser.
3. **No real iPhone.** Open the same link in a Chrome window on the laptop and answer there; say it was the laptop.
4. **The app did not build** ("THE APP DIDN'T BUILD" in the summary). Fix the build (see `ios/README.md`), or run the same segment with `make stage-demo`.

**Checked** (see `test-evidence.md`, "iOS stage"): `cd web && npm run e2e:stage-ios` runs Runbo's side headless on the Wi-Fi address, not 127.0.0.1.

## One-command rehearsal test

From `web/`:

```sh
npm run smoke
```

or from the repository root:

```sh
make smoke
```

This boots its own agent and production web stack on the LAN address, drives three browser contexts with real clicks/taps (requester laptop, Helper phone emulation, Scout phone emulation on the stage view), uses `DEMO_MODE=human`, tries a wrong PIN before the right one, and verifies the receipt split. Google Chrome must be installed. Evidence: it passed from a fresh `git clone` + `npm ci` with 8/8 checks in 34.7 seconds, including the initial build. Record a fresh result before the show:

2026-12-05, `912e1a2`, the dev laptop (macOS, Node 26.13, headless Chrome, production web build, LAN address): `npm run smoke` passed 13/13 checks in 27.6 s (invite visible at 25.1 s, Helper yes to PIN inside 0.1 s, check-in to receipt 0.8 s, no-match ask on its one line in 129 ms). `npm run e2e:mobile` passed 11/11, `npm run smoke:takeover` 10/10 and `npm run e2e:sound` 4/4. Not the filming machine: repeat them there before the show.

Useful deeper checks from `web/` when time allows:

```sh
SMOKE_WEB_URL=http://LAN_IP:3000 npm run e2e:mobile       # against agent human-mode stack
DJANGO_WEB_URL=http://LAN_IP:3000 npm run e2e:django      # against a running Django stack
DJANGO_WEB_URL=http://LAN_IP:3000 npm run e2e:django-mobile
```

## Django backend path (only when rehearsed)

For the genuine run with real people on their own phones (Adarsh vouches, Runbo accepts, real texts, a Stripe test split), follow [`real-run.md`](real-run.md); `make real-rehearsal` rehearses it first with nothing delivered.

The Django path is real and browser-tested, but it is not the default stable demo. Use it when a both-human Scout+Helper flow matters more than the simplicity of the agent path and Jimmy confirms the backend is ready.

```sh
cd backend
uv run python manage.py migrate
uv run python manage.py seed_demo
QUESTMASTER_FIXTURES=true uv run uvicorn config.asgi:application --host 0.0.0.0 --port 8000
```

Terminal 2, web:

```sh
cd web
ONEAWAY_BACKEND=django npm run start -- --hostname 0.0.0.0
```

For AI stand-ins on Django, start the backend itself with the stand-in flag (`STAND_IN_MODE=demo QUESTMASTER_FIXTURES=true uv run uvicorn ...`) and run the timeout worker in another terminal:

```sh
cd backend
uv run python manage.py run_timeouts
```

Known Django caveats:

- Tests used `QUESTMASTER_FIXTURES=true` and DEBUG dev auth (`X-Dev-User`), not a real Supabase sign-in.
- `/s/<token>` is the human Scout page, `/h/<token>` the Helper page, and `/c/<code>` the QR check-in page.
- `submission/backend-gaps.md` is the current gap list. In particular, the run screen cannot step backwards after some decline/replacement branches.
- Jimmy's Django Stripe hold/capture/Connect work has landed (#37, #38; the earlier PR #34 was closed as superseded). The Django stack is still the backup, not the demo stack; rehearse it before relying on it.

## Stripe test-mode truth

Use this exact mental model:

1. With an `sk_test_` key, the agent creates and confirms a Stripe **test** PaymentIntent for 2000 CAD using a Stripe test payment method.
2. The split is 1600 cents to the Helper and 400 cents to the Scout.
3. Stripe Connect is now enabled on the sandbox. Completion provisions test connected accounts and makes the $16/$4 Transfers, and stamps `tr_...` ids on the ledger rows.
4. Verified on the agent stack in human mode: PaymentIntent `pi_3UjN9VI4GNe34CQm1ommfyuB` (2000 CAD, succeeded, test mode), Transfer `tr_3UjN9VI4GNe34CQm1yUE0GxO` (1600 CAD to the Helper test account) and `tr_3UjN9VI4GNe34CQm1cl71JLi` (400 CAD to the Scout test account). Details in `test-evidence.md`.
5. If Stripe is missing or errors, the run keeps the simulated ledger and no Transfers are made. Never claim a real payout, real card, or real money movement.

Spoken wording (the screens do not say it): “The reward is in Stripe test mode: a test card, no real money. The PaymentIntent is confirmed and $16 and $4 went out as test Transfers.” If Stripe errors, say: “PaymentIntent confirmed; split recorded; no Transfers this run.”

Verified 2026-12-05 on `912e1a2`, simulated mode, the test key loaded only into the agent process: one run completed in 16.6 s with a PaymentIntent for 2000 CAD, test connected accounts for the Scout and the Helper, and two Transfers of 1600 and 400 cents CAD. The ids are on that run's receipt.

## Cross-device pre-show check (do once, on the actual network)

The Helper link and the stage route must open from a second device on the same network, using the laptop's LAN address, never `localhost`.

1. `LAN_IP=$(ipconfig getifaddr en0)`; start both services as above.
2. On the requester laptop, open `http://LAN_IP:3000`.
3. On a real iPhone, open the stage or loop link and the Helper link. For Django, also open `/s/<token>` and `/c/<code>` once. Check rendering, safe areas, tap targets, keyboard behavior, and whether the page resumes after the screen locks.
4. Test the mic once on the exact browser/origin. If the mic is absent or the transcript is poor, type the ask; do not fight the input method on stage.
5. A phone-hotspot or guest network that isolates clients (“AP isolation”) shows up here as the page not loading. Use the hotspot below.
6. Set Auto-Lock to Never on the Helper phone for the demo, or keep the phone awake manually. The web app attempts a wake lock and a tiny muted inline video where `navigator.wakeLock` is unavailable, but this has not been proven on a real iPhone.
7. Open the QR link in the same browser the Helper will use. If the camera opens one browser/in-app view and the Helper later uses another, localStorage does not carry the remembered yes.

Record the result:

`[[FILL: real iPhone model/browser, pages opened, Auto-Lock setting, venue network or hotspot used, result]]`

## Hotspot fallback

Use it when the venue Wi-Fi blocks device-to-device traffic or drops.

1. Turn on Personal Hotspot on a phone that is not one of the demo phones. Join the laptop, the Scout/Helper phone and any requester device to it.
2. Read the laptop's new address: `ipconfig getifaddr en0` (typically `172.20.10.x`). It is a different `LAN_IP`.
3. Restart the agent in the same mode (`DEMO_MODE=human` when that is the run). `npm run demo` should auto-detect the hotspot address; verify the origin it prints before continuing. Restarting the web server is not needed; it reads the browser's own origin.
4. Run `cd agent && npm run demo:reset`, then re-open the requester at `http://NEW_LAN_IP:3000`. Old Helper links and QR codes from the old network are dead; scan the new one.
5. The hotspot has no internet if the phone has no data. The agent then uses its recordings for the model stages (it probes OpenRouter for 1.5 seconds first), and the run still works.

## Network checklist

- [ ] Confirm venue Wi-Fi name/password before rehearsal.
- [ ] Join presenter laptop, requester device, Scout phone, and Helper phone to the same correct network **or** confirm the production service is reachable from each device's own network.
- [ ] Check whether the venue network uses client/AP isolation. If yes, switch to hotspot before the show.
- [ ] Disable VPNs/proxies that block local or hosted service traffic.
- [ ] Open the health-check URL on every device.
- [ ] Send one test Helper link through the actual share channel; if a human Scout vouch is wired on Django, send one test Scout link too.
- [ ] Confirm links open in mobile Safari/Chrome without install or unexpected login.
- [ ] Prepare hotspot as backup: `[[FILL: hotspot name]]` / password stored privately.
- [ ] If using SMS/provider messaging, confirm trial-recipient restrictions before relying on it.

## Preset live scenario

The scenario file is `agent/demo/scenario.json`. Before judging, confirm it matches the consenting people below and re-run `npm run record-demo` if you want the fallback fixture to match. Do not use fictional sample contacts in the judged run.

Document cast key: `[SCOUT]` = Adarsh; `[HELPER]` = Runbo Li. Use the names from this line when reading bracketed stage directions aloud.

- Requester: Rayan
- Demo operator/backup narrator: Jimmy
- Scout (first degree): Adarsh, Magic Hour; Rayan knows them personally; role left editable in `scenario.json`
- Helper (second degree, from Adarsh's own contacts): Runbo Li, CEO of Magic Hour; Rayan knows them personally; placeholder email on file, so set a real one before sending a real invite
- Quest ask: `I want an intro to a CEO` (Toronto, this week). The other presets route to Jimmy Chung → Sammy (designer) and Adarsh → Nitya (video); see the table above. Nitya and Jay are in Adarsh's network, Sammy and Jack in Jimmy's.
- Reward: `$20 CAD` in Stripe test mode with a Stripe test payment method. No real money moves.
- Split: `$16 Helper / $4 Scout` (80/20), recorded in the ledger and sent as two test-mode Transfers (Connect is enabled); if Stripe errors, the split stays ledger-only.
- Success criterion: the receipt shows the Rayan → Adarsh → Runbo Li path, the outcome, and the split.

Scout onboarding and privacy for the v5 story: a Scout onboards once and connects contacts with consent. Those contacts stay private to the Scout and are never shown to the requester. OpenRouter ranks Helper candidates from the Scout's own contacts; in this scenario Runbo Li is ranked from Adarsh's contacts. Grok may add public context, but it is not the source of the private contact graph.

Stand-ins for this scenario (named aloud, not marked on screen): if Adarsh does not supply the vouch, the vouch is an AI stand-in. If Runbo Li does not accept on a phone before the simulated demo window closes, the acceptance is an AI stand-in. If a phone does accept in simulated mode, that person is the Helper: no AI stand-in accepts or checks in for them, and they check in with the PIN. In agent human mode, no AI stand-in accepts or checks in for Runbo Li; if he does not answer, the quest expires.

Tell judges when a participant is pre-arranged: “We pre-arranged willing participants for a live room demo, but the routing, link acceptance, check-in, and receipt are happening live. If a person does not answer in the mode's demo window, we say so out loud: the answer is an AI stand-in, or the quest expires in human mode.”

## Stage setup — 30 minutes before judging

- [ ] Run `npm run smoke` once and record the fresh result.
- [ ] Start the agent and web UI with the commands above, then `cd agent && npm run demo:reset` for a clean state.
- [ ] Open requester home in the primary browser window; zoom so text is readable from 2 meters.
- [ ] Decide whether the second screen will show `/stage/<questId>` or `/loop/<questId>` and how it will be opened once the quest id exists.
- [ ] Confirm voice entry on the exact browser/origin or decide to type.
- [ ] Open health-check or `/metrics` on Jimmy's device.
- [ ] Scout phone on home screen with messages/share channel ready if a human vouch is expected on Django.
- [ ] Helper phone on home screen, not already on the accept page.
- [ ] Set Helper phone Auto-Lock to Never; do the same for Scout/QR phones if used.
- [ ] Turn on Do Not Disturb without blocking the demo share channel.
- [ ] Confirm system clock and expiry window are correct.
- [ ] Clear old quests/receipts that could confuse the demo.
- [ ] Confirm only a Stripe test-mode key is present (`sk_test_`; the agent refuses anything else); no live payment path is enabled.
- [ ] Press a key once, then check the sound state (tones, voice or off) and the room's speakers.
- [ ] Tap each preset once and check the route in the table; tap Pastry chef and see the no-match line; `npm run demo:reset` again.
- [ ] Rehearse the phone takeover once: scan from `/stage`, tap yes, type the PIN.
- [ ] Confirm the rehearsal receipt shows two `tr_...` test Transfers. Also rehearse the fallback line: “PaymentIntent confirmed; split recorded; no Transfers this run.”
- [ ] Rehearse the human/AI stand-in disclosure lines for the exact mode being used.
- [ ] Check real iPhone Safari rendering once; Chrome emulation is not proof.

## Live run click path

1. Show requester home/create screen.
2. Type the preset ask or press the mic and speak it.
3. Press the one primary action.
4. Narrate the state as created, then scouting.
5. Let the field of faces narrow; point out that the movement follows real events rather than a canned timer.
6. Show the Scout lock-in. On Django, use the Scout link; on agent mode, say that the vouch is an AI stand-in.
7. Show Helper candidates ranked from Adarsh's own contacts; Runbo Li is the selected Helper.
8. Open `/loop/<questId>` on the second screen when the audience asks how it works, or keep it visible throughout if the projector setup allows.
9. Helper opens the zero-install link, reads referral/terms, and accepts, or the mode's disclosed stand-in/expiry branch happens. Say which one happened.
10. Complete the compressed CEO-introduction favor: one concrete reply, piece of advice, or next step Rayan can act on.
11. In agent human mode the requester reads/shows the PIN and the Helper enters it. In Django mode the requester can show the check-in QR beside the PIN; the Helper scans it or enters the PIN.
12. Use the mode's real confirmation path. On Django, requester and Helper both confirm completion.
13. Narrate vouched, accepted, checked in, completed.
14. Show route timeline, concrete outcome, reward split, and Stripe test-mode evidence.
15. Say exactly which steps were human, which were AI stand-ins, whether the PaymentIntent was confirmed, whether the split was transferred (test mode) or ledger-only, and that no real money moved. Then, if there is time, tap Pastry chef to show the no-match line.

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

- Treat this as an expected branch when stand-in mode is enabled, not as a failure.
- Whenever the vouch is read out, say: “That vouch is an AI stand-in for Adarsh; the signed route and later confirmations are still real product state.”
- In agent human mode there is no Scout page, so do not promise a live Scout tap.
- Never describe a model-written vouch as Adarsh's own words.

### Helper does not respond

- In simulated mode, let the configured `SIM_DELAY_MS` window expire; a non-instant human answer is normal.
- If the stand-in answered, say: “That acceptance is an AI stand-in for Runbo Li.”
- In human mode, wait or let the quest expire. No stand-in will rescue it.
- Never fabricate an acceptance.

### Both participant steps time out

- Use the exact disclosure when simulated stand-ins answer both: “Both Adarsh's vouch and Runbo Li's acceptance were AI stand-ins. We are telling you instead of hiding it; the routing, signed links, state transitions, and receipt are real.”
- Do not improvise wording that makes either line sound human-written.

### QR scanner or camera fails

- Use the PIN fallback immediately.
- If PIN entry fails, show the pending state; do not claim completion.

### Hosted AI/provider fails

- Say that the AI stage fell back if asked; `agent/data/demo.log` records it locally.
- Show that deterministic routing/check-in still works.
- If the AI stand-in lines are unavailable, say that the participant step did not complete rather than reading a canned line as if it arrived live.
- Do not hide the failure; judges reward a running product and honesty.

### Stripe errors or Transfers do not appear

- If the PaymentIntent fails, say the reward stayed in the simulated ledger.
- If the Transfers fail or Connect errors, say the PaymentIntent was confirmed and the split recorded but no Transfers were made.
- Never improvise `tr_...` ids or call ledger rows Transfers.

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
9. Confirm the stand-in disclosure lines match the cast and mode.
10. Run health-check: `curl http://LAN_IP:8787/health`.
11. Start the next rehearsal from the requester home screen.

## Rehearsal pass/fail gate

A rehearsal is green only when all are true:

- [ ] One-action dispatch worked without operator touching hidden admin state.
- [ ] Type-or-voice entry worked as planned, or typing was used without confusion.
- [ ] The field-of-faces route followed real stream events.
- [ ] The second screen showed `/stage/<questId>` or `/loop/<questId>` correctly.
- [ ] The Scout vouch was either human or named aloud as an AI stand-in.
- [ ] The Helper acceptance was either a real zero-install phone accept or named aloud as an AI stand-in.
- [ ] PIN/QR check-in and the mode's confirmations completed, or any rehearsal-only automation was disclosed honestly.
- [ ] Receipt showed the correct Rayan → Adarsh → Runbo Li path and split.
- [ ] Stripe wording matched reality: test card, no real money; PaymentIntent/ledger/Transfer status stated exactly.
- [ ] Real iPhone check, Auto-Lock mitigation, and venue-network/hotspot decision were completed.
- [ ] Pre-arranged participant disclosure was given.
- [ ] Reset completed in 60 seconds or less.
- [ ] Backup video/static fallback was present locally.
