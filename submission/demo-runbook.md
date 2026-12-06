# OneAway — demo commands

The pitch is `pitch.md`. This file is how to start, reset, and check it. Do not print env values. Names only: `OPENROUTER_API_KEY`, `DEMO_REQUESTER_SUB`, `DEMO_SCOUT_SUB`, `STAGE_SCOUT_EMAIL`, `STAGE_HELPER_EMAIL`, `STRIPE_SECRET_KEY`.

Show order: the web picture on the laptop, then two simulators and the judge's iPhone against the deployed API.

## Tomorrow: exact commands

### Health, anyone, before the room opens

```sh
curl -fsS https://api.34-122-232-9.sslip.io/api/health
curl -fsS -o /dev/null -w "%{http_code}\n" https://34-122-232-9.sslip.io/
```

The API answer is `{"status":"ok","database":"ok"}`. The web answer is `200`.

Checked while this page was written: both returned that.

### (a) Deployed stack

**Jimmy only.** These SSH to the VM `oneaway` (`us-central1-a`, project `stan-516601`) from an authorized checkout. Rayan does not run them unless Jimmy has handed over that login.

Ship the merged main and keep the demo stamps off:

```sh
make deploy REF=origin/main
make deploy-labels LABELS=off
```

`make deploy` archives that commit, builds the web, migrates, and restarts. It does not overwrite `/etc/oneaway/secret.env`.

Reset the dedicated live accounts. Both people must already have signed in once. The command refuses an open reward hold. It reads `DEMO_REQUESTER_SUB` and `DEMO_SCOUT_SUB` from the server env and does not print them.

```sh
sudo systemd-run --wait --pipe --collect -p User=oneaway -p Group=oneaway \
  -p WorkingDirectory=/opt/oneaway/app/backend \
  -p EnvironmentFile=/etc/oneaway/backend.env -p EnvironmentFile=/etc/oneaway/secret.env \
  -p EnvironmentFile=-/etc/oneaway/stripe.env \
  /opt/oneaway/app/backend/.venv/bin/python manage.py reset_live_demo
```

Jimmy runs that over SSH (`gcloud compute ssh oneaway --zone us-central1-a --project stan-516601`), or uses the persona reset below.

Persona seed plus Rayan's app on a simulator, real email to the Scout and Helper inboxes named by `STAGE_SCOUT_EMAIL` and `STAGE_HELPER_EMAIL`. **Jimmy only** if this laptop is not logged into GCP. Rerun between those runs.

```sh
make demo-deployed
```

That is the one-simulator path (Rayan as `demo_rayan`, invites by email). The table path, after the reset, is two simulators and the judge's phone:

```sh
STAGE_MODE=live make stage-demo-ios
```

This build does not sign the app in. `ios/Config/Local.xcconfig` needs the Supabase URL and anon key (see `Local.xcconfig.example`). Sign Rayan in on the first simulator as the dedicated requester. On the second simulator, open the Scout email and then the Scout link in Safari. When that page copies the Helper link, the terminal prints the QR. The judge scans it. Ranking is the deployed QuestMaster. The model chooses only from people already in the graph. If the key is still empty, the keyword path runs silently. Do not mention it. A hung model call can take up to `RANK_AGENT_TIMEOUT` (45 seconds). Keep talking about the route. Do not restart the quest.

### (b) Local fallback

Use this when the health checks fail. Say "this pass is on the laptop."

**Web picture (agent stack).** Default stand-in delay is 3 seconds. Do not set `SIM_DELAY_MS` for the opening minute.

```sh
(cd agent && npm ci)
(cd web && npm ci && npm run build)
```

Terminal 1:

```sh
(cd agent && npm run demo)
```

Terminal 2:

```sh
(cd web && ONEAWAY_AGENT_URL=http://127.0.0.1:8787 npm run start -- --hostname 0.0.0.0)
```

Open `http://localhost:3000`. Reset and health:

```sh
(cd agent && npm run demo:reset)
curl -fsS http://127.0.0.1:8787/health
```

`ok` true is enough. `mode` is `simulated` unless `DEMO_MODE=human` was set. The four chips still route if `OPENROUTER_API_KEY` is missing or empty: they replay recorded scores.

**Phones, local Django, no VM.** Blanks outside keys, so ranking is the rule path and nothing is emailed or charged.

```sh
make real-stack
```

Run the `make ios-run API=...` line it prints. Health is `curl -fsS http://127.0.0.1:<backend port>/api/health` using the backend URL in that same printout.

**Two simulators and a phone, local, no model wait:**

```sh
STAGE_AI=rules make stage-demo-ios
```

All three people on this Mac, no real phone:

```sh
STAGE_AI=rules make stage-demo
```

### Reset between judges

| Path | Command | Who |
|---|---|---|
| Deployed dedicated accounts | the `reset_live_demo` block above | Jimmy |
| Deployed persona + one simulator | `make demo-deployed` | Jimmy, if GCP login is his |
| Deployed two simulators | Ctrl-C, then `STAGE_MODE=live make stage-demo-ios` again, after a fresh Scout link | whoever is on the demo laptop |
| Laptop web | `(cd agent && npm run demo:reset)` | whoever is on the demo laptop |
| Local Django phones | Ctrl-C `make real-stack`, start it again | whoever is on the demo laptop |

Never reuse the previous Helper QR.

## Taps, once the pitch reaches the phones

1. Rayan's simulator: **New quest**, `I want an intro to a CEO`, **Cash**, `20`, **Find my person**, hold. The receipt should show $16 and $4. If a rehearsal was started at `100`, read the 80/20 split that is actually on screen.
2. Adarsh's simulator: open the Scout link, leave Runbo selected, one line, **Vouch**, **Copy the link**.
3. Judge's iPhone: scan, **Yes, I'll help**, type the PIN, **Check in**, **It happened**.
4. Rayan's simulator: **It happened**, then **Receipt**.

On the local stand-in, skip **Claim your reward**: that Stripe stand-in is on `127.0.0.1`, which the phone cannot reach. Say the share is unclaimed and the receipt still shows the split. On the deployed server, open the claim only if it was rehearsed, and read the status the page shows.

## If it breaks

The sentences to say are in `pitch.md`. The command map:

- VM down: local section above.
- Phone will not open the QR: paste the copied Helper link into the laptop browser, or play Jimmy's iOS recording and call it a recording.
- Ranker stuck: wait out the 45 second budget once. Then stop and use the laptop receipt.
