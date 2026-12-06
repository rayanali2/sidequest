# Test evidence: human-driven runs and mobile reliability

Run on 2026-12-05 from branch `fm/sq-mobile-human`, macOS, Chrome (headless, driven by `playwright-core`), against production builds (`next start`) on the laptop's **LAN address** (not localhost). Three separate browser contexts per run: requester 1280×800 laptop; Scout and Helper 390×844 iPhone emulation (touch, mobile, iOS Safari user agent). Every step is a real click or tap. No stand-in, no shell, no API calls on anyone's behalf (the only direct API call is in the "second check-in" test, which exists to prove idempotence).

Not run: a real iPhone, real Safari (WebKit), real venue Wi-Fi. Chrome emulation does not reproduce Safari's rendering, safe-area insets, autolock or tab freezing. See Risks.

## How to rerun

| What | Command (from `web/`) |
| --- | --- |
| Agent stack, human mode, 3 contexts (boots its own stack, builds web once) | `npm run smoke` (or `make smoke`) |
| Mobile reliability, agent stack | `SMOKE_WEB_URL=http://LAN_IP:3000 npm run e2e:mobile` (stack in `DEMO_MODE=human`) |
| Django stack, 3 contexts | `DJANGO_WEB_URL=http://LAN_IP:3000 npm run e2e:django` |
| Django mobile reliability | `DJANGO_WEB_URL=... npm run e2e:django-mobile` |

Needs Google Chrome installed. `npm run smoke` passed from a fresh `git clone` + `npm ci` (agent and web): 8/8 checks, 34.7 s including no prior build.
Django stack used: `manage.py migrate` + `seed_demo` on a scratch SQLite file, `QUESTMASTER_FIXTURES=true`, uvicorn, web with `ONEAWAY_BACKEND=django`, `STAND_IN_MODE` off.

## 1. Human-driven end to end

| Stack | Result | Time to finish | Notes |
| --- | --- | --- | --- |
| agent, `DEMO_MODE=human` | PASS | 28.6–34.7 s (4 runs) | Invite visible ~22–28 s after Start; Helper yes → PIN on requester ~5 s; check-in → receipt ~1 s; split $16.00 / $4.00 / $20.00; no receipt before the Helper checks in |
| agent, human, **Stripe test mode** (`sk_test_`, no connected accounts) | PASS | 29.5 s | PaymentIntent confirmed for 2000 CAD in 1.1 s; split recorded against it. Transfers not made (no `STRIPE_*_ACCOUNT` set) |
| Django (`ONEAWAY_BACKEND=django`) | PASS | 30.5 s (clicks as fast as a script can) | Scout link → vouch → copy Helper link → yes → PIN → both "It happened" → receipt. 4 runs, all pass |

Django timeline of the passing run: ask 0.9 s, Scout link 2.7 s, Scout vouched 2.9 s, Helper yes 3.2 s, **requester sees PIN 27.6 s**, Helper checked in 27.7 s, both confirmed 28.6 s, receipt 30.4 s.
The 24 s between the Helper's yes and the PIN on the requester's screen was the requester screen playing its reveals in order (`minSearch`, `field.whenIdle`, `minDraft`) because every event had already arrived. **Fixed (stage hardening):** the live stream is now read ahead (`web/lib/pacing.ts`), and once a real phone's yes has arrived every remaining hold drops to 0.4 s and a running reveal is cut after 1 s. Agent-stack smoke after the fix: helper tapped yes 23.0 s, requester sees the PIN 23.0 s (was 5.4 s on the same stack before the change, 24 s on Django). Simulated mode pacing is unchanged (unit-tested).

Agent mode has no Scout page: the Scout's vouch is an AI stand-in, so the Scout phone follows `/stage/<id>` (reached `data-done=true`). The Scout's own page (`/s/<token>`) is Django-only and was exercised there.

## 2. Mobile reliability (all PASS after the fixes below)

Agent stack, 10 tests: double tap on Yes lands once and a reload keeps the Helper in; a lost accept answer then a second tap gets the Helper in; a different phone on a taken link is told "Already taken"; offline PIN entry fails softly, keeps the PIN, then a double tap checks in once; a second check-in after the first is success; requester offline during the Helper's yes then back (PIN back 7 s after reconnect, state rebuilt from the event history); tab returning from the background reopens the stream at once; slow 3G; tap targets / input zoom / sideways scroll; no Web Speech API (mic hidden, typing works, no `wakeLock`).
Django stack, 5 tests: `/c/<code>` on a third phone (opening alone does not check in, double tap checks in once, same code again is "checked in"); Helper offline while a check-in lands, back online → card current in 26 ms (refetch on return); Scout double tap on Vouch and Copy sends once (one POST each in the Django log); slow 3G (Scout page open in 4.5 s, vouch works); audit of Scout, Helper (invite and PIN) and `/c` pages.

Slow 3G (400 kbit/s, 400 ms RTT, Chrome throttling): Helper page to a visible Yes button 23.5 s (cold, ~150 KB gzip of script), tap to PIN box 3.2 s, then check-in and receipt succeed.

### What broke and what changed
- **Double tap or a retry after a lost answer showed "Already taken or expired"** although the yes had gone through (agent returned 409). Now the page remembers its own earlier tap (localStorage, written before the request); a 409 after that tap resumes. A different phone still sees "Already taken". `app/api/invite/[token]/route.ts` returns the agent mode with the 409.
- **A second PIN check-in returned an error** though the first succeeded. The check-in route now treats "already CHECKED_IN/COMPLETED" as success.
- **Taps before hydration did nothing** on slow links (the server draws the Yes button first); on 3G the Helper was stuck. The button is disabled until the page's script has run (`lib/hydrated.ts`).
- **Double taps** are blocked with a ref on the Helper, Scout and `/c` buttons, so only one request goes out.
- **Half-dead streams after the phone sleeps**: the requester's stream and the stage view now reopen on `visibilitychange`, `pageshow` and `online`; the Django Helper card refetches on the same events (`lib/wake-lock.ts`).
- **Safari**: `viewport-fit=cover` plus safe-area padding for the header, Helper/Scout/check-in shell, PIN and progress docks; `touch-action: manipulation` (no double-tap zoom); sticky hover neutralised on touch; the two header toggles are 44 px on touch widths. Inputs were already ≥16 px (no focus zoom); pages use `100dvh`. All in `app/mobile.css` so the design pass is not in conflict.
- **Wake lock**: `useKeepAwake` on the Helper, Scout and `/c` pages. Over plain `http://LAN_IP` Safari (and Chrome) do not offer `navigator.wakeLock` (secure contexts only), so there it is a no-op, by design.

## Risks for the stage
1. **Never run on real iPhone Safari.** WebKit rendering, real safe-area insets, `100dvh` with the collapsing toolbar and the keyboard are checked by code and Chrome emulation only. Open the Helper, Scout and `/c` pages once on a real phone before the show.
2. **Screen autolock on the Helper's phone** (30 s default on iPhone) while waiting for the PIN. Wake lock does not exist on http. **Mitigated:** when `navigator.wakeLock` is missing, `useKeepAwake` plays a 1 px, muted, looping 1.7 KB inline video (`lib/wake-lock.ts`) until check-in; covered by an e2e test that checks the video plays and is removed after check-in. Not proven on a real iPhone (iOS may still refuse the playback without a recent tap, which is why a touch retries it). Still worth setting Auto-Lock to Never on the Helper phone, or serving https.
3. **Camera app opens the QR link in a different browser/in-app view** than the one the Helper then uses: the remembered yes lives in that browser's storage, so a second accept from another browser on the same invite shows "Already taken" (agent mode). In Django mode the accept is idempotent server side.
4. **PIN lag on the requester screen** (about 24 s when Scout and Helper answer instantly): fixed for human mode, see section 1.
5. **Venue Wi-Fi with client isolation** blocks phone → laptop. Use the phone hotspot or test first; `PUBLIC_BASE_URL` and the web origin must be the LAN address.
6. Stripe: the PaymentIntent works with the test key (now confirmed with `pm_card_bypassPending`, funds available at once). With no `STRIPE_*_ACCOUNT` set the agent now provisions two test connected accounts once (Scout Rythm Panchal, Helper Runbo Li; Stripe test data only), caches the ids in SQLite, makes the $16 / $4 Transfers at check-in, stamps `tr_...` ids on the ledger rows and shows "Stripe test mode" plus the ids on the receipt. **Live check on this sandbox account: Connect is not enabled** (`You can only create new accounts if you've signed up for Connect`). The code logged `stripe connect unavailable`, kept the ledger split and finished normally (PaymentIntent `pi_3UjGbII4GNe34CQm04ttfsxm`, 877 ms; no Transfers). Transfers are covered by mocked tests only until someone enables Connect in the Stripe test dashboard. Reward amounts are still simulated cents.
7. Agent runs here used the recorded fixtures (no OpenRouter or Grok keys). Live model latency was not measured.
8. Django run used fixtures and dev auth (`X-Dev-User`); no Supabase sign-in.

## Re-verification of `main` at `be820b5` (PRs #37 to #52 merged)

Run on 2026-12-05 from branch `fm/sq-reverify`, macOS, Chrome headless, production web build on the laptop's LAN address. No code in `web/`, `agent/`, `backend/`, `ios/` or `contract/` was changed: nothing regressed, so nothing was repaired.

| Check | Command | Result |
| --- | --- | --- |
| Agent tests | `cd agent && npm test` | **72/72 pass**, 16.4 s |
| Web unit tests (Django translator) | `cd web && npm test` | **10/10 pass** |
| Web build | `cd web && npm run build` | OK |
| Agent stack, human mode, 3 contexts | `cd web && npm run smoke` | **PASS, 8 checks, 26.9 s** (invite 24.8 s, Helper yes 25.1 s, PIN 25.9 s, receipt 26.8 s; $16.00 / $4.00 of $20.00 CAD, Rayan, Rythm Panchal, Runbo Li unchanged) |
| Agent stack, simulated | `cd agent && npm run dry-run` (replay of the recorded run), plus the simulated e2e in `npm test` | OK, quest reaches `SCOUTING` with the recorded rank; e2e and stripe tests pass |
| Django stack, 3 contexts, clicks only | `DJANGO_WEB_URL=http://LAN_IP:3000 npm run e2e:django` | **PASS, 14 checks, 12.1 s** (Scout link 4.5 s, Helper yes 5.9 s, PIN 9.2 s, both confirmed 9.7 s, receipt 12.0 s) |

Django stack: scratch SQLite, `manage.py migrate` and `seed_demo` (what `make migrate seed` runs), `QUESTMASTER_FIXTURES=true`, uvicorn, web with `ONEAWAY_BACKEND=django`, `STAND_IN_MODE` off for the e2e. The e2e now also asserts the real receipt, test-money marks and no AI mark on a human-answered run (#52); all of those pass.

**Stand-in run (`STAND_IN_MODE=demo`, `TIMEOUT_SCOUT_S=4 TIMEOUT_HELPER_S=4`, `manage.py run_timeouts`).** Nobody answered, so the stand-ins vouched for Runbo Li and accepted. Check-in by QR (`/api/checkin/<code>`), Requester confirmed, Helper confirmed with a link minted in a Django shell (no inbox to carry it). Result `COMPLETED` after 41 s; the receipt endpoint and `/receipt?quest=<id>` in the browser show:
- Helper Runbo Li `$16.00` `ALLOCATED`, marked "test money".
- Scout Rythm Panchal `$4.00` `WITHHELD`, "Not given" with an AI mark (backend label: "not given, an AI stand-in answered").
- Message: "$16.00 CAD Helper (simulated). The Scout's $4.00 CAD isn't given or charged: an AI stand-in answered for them."
- Vouch line marked "AI stand-in"; Helper line "Answered first; then the Helper answered in person"; check-in method (QR) and both confirmation times.

**Stripe sandbox, agent stack, human mode (key loaded only into the process environment from the main local `agent/.env`, never printed or copied).** Agent and web started by hand with `DEMO_MODE=human` and the key in the environment (the smoke harness blanks every key, so it cannot do this itself), then `SMOKE_WEB_URL=... npm run smoke` drove the three contexts: **PASS, 8 checks, 37.6 s**. `demo.log` for the run, with `livemode=false` read back from the Stripe API:
- PaymentIntent `pi_3UjN9VI4GNe34CQm1ommfyuB`, 2000 CAD, `succeeded`, `livemode=false`.
- Connected accounts auto-provisioned: Scout `acct_1UjN9VEvCIqqOmgn`, Helper `acct_1UjN9YI3exz8RHyE` (test data).
- Transfers: Helper `tr_3UjN9VI4GNe34CQm1yUE0GxO` 1600 CAD to the Helper account, Scout `tr_3UjN9VI4GNe34CQm1cl71JLi` 400 CAD to the Scout account, both `livemode=false`.
- No Stripe fallback line in `demo.log` (its only fallback is the unrelated discovery stage, no Grok key).

**Bug found and fixed (agent/).** The first run with Connect on made the PaymentIntent and the accounts but both Transfers failed with `insufficient_capabilities_for_transfer`: the accounts were created with `transfers` requested but stayed `inactive`, because `business_profile[product_description]` and `individual[relationship][title]` were still due. `agent/src/stripe.ts` now sends both; the ledger fallback is unchanged (the failed run still finished and kept the split). `agent/test/stripe.test.ts` asserts the account parameters. Agent tests 72/72 after the change.

The Django stack's Stripe path was not run against Stripe.

Not run: real iPhone/Safari, `e2e:mobile` and `e2e:django-mobile` (those paths did not change since the last run).

## Re-verification of the agent stack at `fa8d21b` (after #54)

Run on 2026-12-05 from branch `fm/sq-verify-54`, macOS, Chrome headless, production web build on the laptop's LAN address, `ONEAWAY_BACKEND=agent`. #54 changed shared web files (`helper-link.tsx`, `scout-link.tsx`, `invite-card.tsx`, `globals.css`, the new `/stripe/return` page and `claim-return.tsx`). Nothing in `web/`, `agent/`, `backend/`, `ios/` or `contract/` was changed: nothing regressed in agent mode, so nothing was repaired.

| Check | Command | Result |
| --- | --- | --- |
| Agent tests | `cd agent && npm test` | **72/72 pass**, 16.2 s |
| Web unit tests | `cd web && npm test` | **12/12 pass** |
| Web build | `cd web && npm run build` | OK |
| Agent stack, human mode, 3 contexts | `cd web && npm run smoke` | **PASS, 8 checks, 26.5 s** ($16.00 / $4.00 of $20.00 CAD, Rayan, Rythm Panchal, Runbo Li unchanged) |
| Agent stack mobile e2e | `cd web && npm run e2e:mobile` | **11/11 pass** on the second full run (see below) |

**Mobile e2e flake.** The first full `e2e:mobile` run was 10/11: the "no sideways scroll, 44px taps, 16px inputs, viewport-fit=cover" test timed out at `getByRole('button', { name: 'Start' }).click()` while starting its quest (before any audit ran). That test passed alone (`E2E_ONLY=sideways`, 25.0 s) and the whole suite then passed 11/11 on a rerun, so the audit itself, including the 390 px helper and requester checks on the #54 CSS, is clean. The Start timeout was not reproduced and not diagnosed.

**Stripe sandbox, agent stack, human mode.** The test key was read from the main local `agent/.env` into the agent process environment only (never printed, copied or committed; no `agent/.env` in this copy). A throwaway script outside the repo booted the stack with that env and ran `npm run smoke` against it: **PASS, 8 checks, 31.3 s**; the receipt shows "Stripe test charge pi_...". `demo.log` for the run:
- PaymentIntent `pi_3UjNTaI4GNe34CQm0zESpZIN`, 2000 CAD, confirmed.
- Connected accounts provisioned: Scout `acct_1UjNTbRLkDCCIi5f`, Helper `acct_1UjNTdEag9aaw9dJ` (test data).
- Transfers: Helper `tr_3UjNTaI4GNe34CQm0xeqfcGl`, Scout `tr_3UjNTaI4GNe34CQm0niTYYeJ`.
- No Stripe fallback line. The only `fallback` lines are the recorded-fixture stages with no OpenRouter or Grok key (structure, scouts, helpers, discover, draft, summary).

**Scout `/s/` and Helper `/h/` in agent mode.** These two routes read Django tokens through `/api/scout` and `/api/helper`. On the agent stack the agent has no such tokens, so both pages show the existing "Couldn't open this link" screen (header, one heading, one line), with no reward-claim button, no pick form and no sideways scroll. The Django-only additions are therefore not reachable and not half-wired there. (Screenshots taken in a 500 px wide headless window; the browser tool would not go narrower. The 390 px phone contexts in `smoke` and `e2e:mobile` cover the agent Helper page at `/helper?token=...`, which #54 did not change functionally and which passes the 44 px, 16 px and no-sideways-scroll audit.) The demo path is unchanged: requester, Helper link `/helper?token=...`, PIN, receipt.

Not run: real iPhone/Safari, the Django stack (`e2e:django`, `e2e:django-mobile`; no shared file was touched), `npm run dry-run`.

## CI guard for the agent stack (2026-12-05)

Branch `fm/sq-ci-guard`, on `main` at `5e9a8b4` (#56 and #58 merged), macOS, Chrome headless, production web build, `ONEAWAY_BACKEND=agent`. Nothing in `web/` or `agent/` was changed: #56 did not regress agent mode, so nothing was repaired.

| Check | Command | Result |
| --- | --- | --- |
| Agent tests | `cd agent && npm test` | **72/72 pass**, 16.5 s |
| Web unit tests | `cd web && npm test` | **12/12 pass** |
| Web build | `cd web && npm run build` | OK |
| Agent stack, human mode, 3 contexts | `cd web && npm run smoke` | **PASS, 8 checks, 27.4 s** |
| Agent stack mobile e2e | `cd web && npm run e2e:mobile` | **11/11 pass**, first run |

`e2e:django` was not run: no `web/` change was needed, so Django mode is untouched.

**New CI job `agent-demo`** (`.github/workflows/ci.yml`, runs on pull requests and on main, existing jobs unchanged). It runs `npm ci` in `agent/` and `web/`, `npm test` in `agent/`, `npm run build` in `web/`, then `npm run smoke` in `web/`. The smoke boots its own agent (`DEMO_MODE=human`) and the web build, blanks every API key, uses the recorded fixtures, and drives three browser contexts (requester, Helper, Scout) through ask, invite, yes, PIN and receipt. It uses the Google Chrome already on `ubuntu-latest` via `playwright-core`, so no browser is downloaded. npm and `.next/cache` are cached. No secrets are used. It does not run `e2e:mobile` or the Django stack (the `backend` and `compose` jobs cover Django).

The first CI run of `agent-demo` failed where the laptop did not: on Node 22 two Stripe tests ("hung Stripe is cut off by the timeout budget" and the one after it) were cancelled with "event loop has already resolved", because `AbortSignal.timeout()` is unref'd and nothing else kept the loop alive while the mocked fetch hung. The laptop runs Node 26, where this does not happen. Fixed in `agent/test/stripe.test.ts` only (a ref'd timer held during that test); no agent source changed.

## Simulated stage run and screenshot refresh (2026-12-05)

Branch `fm/sq-shots`, on `main` at `6d7bccd`. macOS, headless Chrome through `playwright-core` (audio muted), production web build on the LAN address, `ONEAWAY_BACKEND=agent`. **This is a simulated run:** `DEMO_MODE=simulated`, `SIM_DELAY_MS=30000` as in the runbook, `SIM_CHECKIN_MS` at its default (4 s). AI models play the Scout Rythm Panchal and the Helper Runbo Li, so the run completes by itself; nobody answered on a phone for the main run. Live OpenRouter and Grok (no `fallback` line in the agent log), Stripe test mode with Connect on.

Numbers for the one solo run (quest `q_bed866e701467ab1`, nothing else running at the time):

| Step | Measured |
| --- | --- |
| Ask sent to Scout named | 9.4 s |
| Ask sent to Helper's yes (includes the 30 s stand-in wait) | 48.0 s |
| Ask sent to quest completed | 52.0 s |
| Structure the ask (Haiku) | 1.7 s |
| Rank contacts, two hops (Sonnet) | 1.2 s mean per call |
| Look up the Helper (Grok) | 6.7 s |
| Write the invite (Haiku) | 2.7 s |
| Stripe PaymentIntent (test mode, 2000 CAD) | 6.7 s |
| Stripe Transfers ($16 Helper, $4 Scout) | 1.6 s |
| Closing summary (Haiku) | 2.6 s |
| Model calls / tool calls / model time | 5 / 4 / 9.5 s |

Stripe test ids from that run: PaymentIntent `pi_3UjOKGI4GNe34CQm0V92wFUg`, Transfers `tr_3UjOKGI4GNe34CQm0Y02H6mC` (Helper) and `tr_3UjOKGI4GNe34CQm0HzzKW7d` (Scout). Test mode, no real money. Receipt screenshots show the ids of the run that was captured at that width.

Checks on the same code: `npm run smoke` 8/8 in 26.7 s (human mode, a different run), `npm run e2e:mobile` 11/11, `npm test` 12/12, `tsc --noEmit` clean. `e2e:django` was not run (no Django stack was started; the shared CSS change is a header width and the composer, stage and voice changes are agent-run screens).

Screenshots, all in `web/screenshots/` at 1920, 1280 and 390 (`-1920`, `-1280`, `-390`): `requester` (ask typed), `search` (routing through faces), `reveal-scout`, `reveal-helper`, `invite` (Helper asked, QR on desktop), `helper` (the Helper's phone page), `helper-accepted` (a second quest where the phone taps yes), `accepted` (stand-in yes), `checkin` (the half second of "Checking in."), `complete` (split on the faces), `receipt` (Stripe test ids), `stage`, `loop`. The `django-*` and `links-*` files are older and untouched.

## The genuine run, rehearsed with every message caught locally (`make real-rehearsal`)

`cd web && npm run e2e:real` boots its own stack (scratch SQLite, `seed_demo`, `QUESTMASTER_FIXTURES=true`, Stripe test mode against `scripts/fake-stripe.py`, Resend and Twilio replaced by `scripts/fake-delivery.py` through `scripts/fake-delivery-shim/`, the production web build) and drives three browser contexts: Rayan at 1280, Rythm and Runbo at 390 (iPhone user agent, touch). **PASS, 17 checks, 19 to 21 s** (two runs after the last change).

- Rythm sets herself up on her phone: renames herself and back, saves her number, deletes the seeded contacts, adds Runbo Li by hand with a phone and an email, connects payouts, and sees that Rayan's quests may reach her.
- Rayan sends the ask. Nobody is texted before the reward is held; after the hold, exactly one text goes to Rythm's number. **Her link is read out of that text, not from Rayan's screen.**
- Rythm is offered Runbo from her own contacts, writes her own vouch, taps "Send it for me". Exactly one text goes to Runbo's number, naming Rythm and Rayan, with no number or address in it. **His link is read out of that text.**
- Runbo sees Rythm's words, says yes, types the PIN from Rayan's screen, both confirm, Runbo claims his share (the stand-in's hosted onboarding is one redirect), and the receipt names Rythm and Runbo, quotes Rythm's vouch, shows the Helper and Scout Stripe test transfers, every amount marked test money, and no AI stand-in anywhere.
- Regression on the same stack after the web changes: `npm run e2e:django` PASS (21 checks), `npm run e2e:django-onboarding` PASS (9 checks), `npm test` 0 failures, `make check-secrets` ok.

Not proven here: a real text or email arriving, Supabase sign-in, Stripe's hosted form, a public URL, iPhone Safari. See `real-run.md` for the checklist a person runs for those.

## Stage flow verified end to end on the agent stack (2026-12-05, `912e1a2`)

Branch `fm/sq-final-pass`, on `main` at `912e1a2` (#72 to #76, #79, #80 merged). macOS, Node 26.13, headless Chrome through `playwright-core` with `--mute-audio`, production web build on the LAN address, `ONEAWAY_BACKEND=agent`. No OpenRouter key was set, so every model stage used its recorded answer; Grok ran live through the logged-in CLI in the screenshot runs only. Nothing in `backend/`, `ios/` or `contract/` was touched and no code changed: nothing regressed.

| Check | Result |
| --- | --- |
| `agent`: `tsc --noEmit`, `npm test` | clean; 88/88 in 22.7 s |
| `web`: `npm run build`, `npm test` | build ok; 18/18 |
| `npm run smoke` | 13/13 in 27.6 s. Ask sent 3.6 s, invite visible 25.1 s, Helper yes and PIN 25.3 s, wrong PIN refused 26.3 s, checked in 26.4 s, receipt 27.2 s. Receipt, requester screen and stage view carry no AI, simulated or test-money text. The Pastry chef ask ended on "Nobody one away yet." in 129 ms with no Helper link |
| `npm run e2e:mobile` | 11/11. Requester return metric 3, Helper page on slow 3G 25.5 s, tap to yes on slow 3G 5.9 s |
| `npm run smoke:takeover` | 10/10 in 88.1 s for both stacks (timings are cumulative across them). Takeover: Helper link 24.7 s, phone opened it 24.8 s, phone tapped yes 52.2 s, checked in 56.4 s, receipt 57.3 s; the stand-in did not overtake the open page. No phone: the stand-in answered and the run reached the receipt with no PIN asked |
| `npm run e2e:sound` | 4/4. A full run: 33 ticks (at most 6 in a second), 2 resolves, 2 locks, 1 yes, 1 split, silent before the first tap; muted plays nothing; the yes floods the screen and the PIN box stays in view; reduced motion gives a still colour |
| Preset routes (recorded scores) | CEO: Rythm Panchal → Runbo Li (921 ms to the Helper). Designer: Jimmy Chung → Sammy (923 ms). Video: Rythm Panchal → Nitya (919 ms). The same video ask typed lower case with an exclamation mark routed the same (913 ms). Pastry chef: no route, cancelled with no invite in 18 ms |
| Simulated run with a Stripe test key | The key was read into the agent process environment only, never printed, copied or committed. Completed in 16.6 s (`SIM_DELAY_MS=1500`): PaymentIntent for 2000 CAD confirmed, test connected accounts for the Scout and the Helper, Transfers of 1600 (Helper) and 400 (Scout) cents CAD. The receipt shows the three ids |

Not run here: a real iPhone, venue Wi-Fi, a live OpenRouter model (so live ranking latency for the presets, and a non-preset ask such as Jay or Jack, were not measured), the Django stack, and the real run (`real-run.md`).

**Screenshots re-shot.** All 68 files below are in `web/screenshots/` at 1920, 1280 and 390 (`-1920`, `-1280`, `-390`) unless noted, from headless muted Chrome on the agent stack, and each was read against the bar. A scan of the rendered text, titles and aria labels found no AI, simulated, test-money or Stripe-test-mode text visible on any demo screen. Hidden elements still exist in the page for the Django build (a `display: none` stand-in mark and test-money line), and the aria-hidden shortlist hover reasons can say "AI video company"; none is shown. The found-fact line is the Helper's own public description (here "builds AI video and image…", from magichour.ai), so it can say "AI" when their company does. The receipt shows plain "Stripe charge" and transfer ids when Stripe ran.

- Same names as before, re-shot: `requester`, `search`, `reveal-scout`, `reveal-helper`, `invite`, `helper`, `helper-accepted`, `accepted` (now a phone's yes with the PIN, not a stand-in's), `checkin`, `complete`, `receipt` (with Stripe ids from the test-key run), `stage`, `loop`.
- New: `reveal-scout-designer`, `reveal-helper-designer`, `invite-designer`, `reveal-scout-video`, `reveal-helper-video`, `invite-video` (each preset's route), `no-match`, `stage-qr` (1920 and 1280 only: the QR is hidden at phone width by design), `helper-yes` (the phone's green flood, held at 260 ms of its 800 ms), `found` (the line and source host under "Asking Runbo.").
- Loop shots show model cells as "recorded" (no model key) and the Grok cell live. `django-*` and `links-*` are untouched.
- Known nit, not a regression: at 390 the found line sits close to the invite message under the faces.

## 2026-12-05 preflight: the combined demo on main (`09f7679`), second laptop

Question: do #95 (`make stage-demo`) and #96 (the table runbook, #94's `/meet` closer) work together on main? Run on a laptop with Xcode, Node 26.13, `uv`, headless Chrome (`--mute-audio`, through `web/scripts/e2e-lib.mjs`; nothing opened in anyone's own Chrome). Not the demo laptop: no `cloudflared`, no `.env` files (so no model, no Stripe sandbox, no live ranking, no dashboard close), no iPhone 17e simulator, no DeviceHub. The runbook's preflight was run as written.

| Step | Result |
|---|---|
| Preflight (runbook "The laptop") | `uv`, `node`, `npm` found; `cloudflared` missing (a person step: install it on the demo laptop, no system software installed here); iPhone 17 and iPhone Air simulators present, 17e absent; no DeviceHub; both `.env` greps fail (no files). The simulator grep printed iPhone 17 Pro lines too: fixed in the runbook. |
| `make stage-demo` (`STAGE_AI=rules`, `open` stubbed so no window appeared) | Booted the stack, seeded the people, connected Rythm's payouts, booted the iPhone 17 and Air simulators and opened Rythm's and Runbo's inboxes. Rayan's app did not build: "No simulator named iPhone 17e", reported on the launcher's own summary line. Everything up to that point worked. |
| `npm run e2e:stage` (the same stack, headless, laptop + two 390 px phones) | 15/15 in 32.8 s, then 15/15 in 21.5 s with the agent stack live on 8787 and 3000, and 15/15 in 21.2 s on the second pass. Receipt names Rythm and Runbo with her own vouch; $80 / $20 split; both paid by Stripe transfer (local stand-in); no page or message says test money. The runbook said 11/11; corrected. |
| Agent stack by the runbook's terminals 2 and 3 (`SIM_DELAY_MS=30000 npm run demo`; web with `ONEAWAY_OPERATOR_CODE` and `ONEAWAY_PUBLIC_ORIGIN`) | `/health` `{"ok":true,"mode":"simulated"}`; `/` 200; `/meet?code=…` 200. Ports 8787/3000 did not clash with `make stage-demo`'s random ports. |
| `npm run smoke:meet` (the closer, a 390 px phone for the judge, on its own ports) | 32/32 in 126.8 s, then 32/32 in 121.3 s. QR up at 30.8 s and 25.5 s; the judge's yes, PIN, receipt with their name and the 80/20 split, remove and reset all pass; the laptop's own pages made no request to the public address. The runbook said about 75 s; corrected to about 2 minutes (the run includes a 60 s "nobody answers for them" wait). |
| Reset between runs | `npm run demo:reset` on the live agent: `{"quests":18,"events":176,"ledger":34,"in_room":0}`. Ctrl-C and `make stage-demo` again came up on a clean database. A second full pass (stage-demo, `e2e:stage`, `smoke:meet`) passed the same checks. |

Found and fixed (docs only): the runbook's simulator grep also matched "iPhone 17 Pro"; "stage e2e 11/11" is 15; `smoke:meet` takes about 2 minutes; the QR comes up at about 30 s; the "needs #95 merged" notes are stale; DEMO.md said `SIM="iPhone 17"` swaps Rayan's simulator for `make stage-demo`, but the launcher ignores `SIM` and uses the 17 for Rythm. No code changed.

Not run here, so still open for the demo laptop: the iOS app (needs the 17e), DeviceHub, a real iPhone, `cloudflared` and a phone reaching the public QR over cellular, live ranking and the Stripe dashboard close (need keys).

## iOS stage: `make stage-demo-ios` (2026-12-05, branch `fm/sq-ios-stage`)

Question: does the iOS segment after the web demo run on this Mac: the Requester's app and the Scout's inbox on two simulators, the Helper's link as a QR for a real iPhone? Mac with Xcode 26.2 (iPhone 17, 17 Pro and Air simulators; no 17e, no DeviceHub), Node 26, `uv`, headless Chrome with `--mute-audio` through `web/scripts/e2e-lib.mjs`; `open` stubbed so no window appeared and nothing played audio. No `cloudflared`, no `.env` keys, no real iPhone.

| Step | Result |
|---|---|
| `STAGE_AI=rules node scripts/stage-demo.mjs --ios` (what `make stage-demo-ios` runs) | Booted the stack, connected the Scout's payouts, built the app (first build fetched its Swift packages, several minutes) and signed in as the seeded Requester on the iPhone 17 (no 17e: it took the next iPhone and printed which). Put the Scout's inbox on the iPhone Air. Started the QR console and chose the Wi-Fi address (no tunnel). Screenshots of both simulators checked: "Hi, <Requester>" with New quest (the seed read Emma at the time); the Scout's inbox with "Your OneAway setup". |
| `npm run e2e:stage-ios` | 9/9 in 18.9 s, names read from the seed (not typed in the test): the console waits, shows the Helper's link as a QR on the Wi-Fi address after the Scout sends, a phone-sized browser opens that link (not 127.0.0.1), says yes, checks in with the PIN, both confirm, "Thank you."; the Requester's receipt; no page says test money. |
| `npm test` (web) | 33/33, including 5 for the console and tunnel logic (fake `cloudflared`, no network). |
| `npm run e2e:stage` (the unchanged `make stage-demo` stack) | 15/15 in 16.9 s. |
| `make ios-ui-stage SIM="iPhone 17"` | Passed (18.7 s). A first run failed with "Mach error -308 server died" while the launcher's simulators were still booted; `simctl shutdown all` and a second run passed. |
| `scripts/check-secrets.sh` | ok |

Not run here, so still open for the demo laptop: a real iPhone opening the QR (the headless phone stands in), `cloudflared` (its output parsing and the Wi-Fi fallback are unit-tested with a fake), the iPhone 17e, DeviceHub, live ranking. The Helper's **Claim your reward** cannot work from a phone: the page only leaves for Stripe's own domain or localhost, and the stand-in lives on the laptop, so the runbook has the phone stop at "Thank you."

## Cast refresh after iOS redesign (2026-12-06)

The agent-stack Scout reveal at 1280 and Django Scout page at 390 were recaptured with the CEO ask. Other historical screenshots have not been refreshed and may show the previous cast. Agent tests (97), web tests (33), the web production build, backend tests (430, nine skipped), the Django human flow (15 checks), and the two-simulator/real-phone stage flow (9 checks) passed locally. The Stripe card-form check requires a Stripe-enabled sandbox; the offline stack did not expose its hold panel.
