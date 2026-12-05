# OneAway

You're closer than you think. One ask becomes a trusted two-hop intro (Requester → Scout → Helper) that ends in a completed outcome.

Plan and tickets: Linear project **OneAway v5** (team SideQuest). Coordination thread: SID-5. See also `COORDINATION.md`.

## Layout

| Folder | What it is |
| -- | -- |
| `backend/` | Django + Django REST Framework, served over ASGI (uvicorn) so Server-Sent Events work: auth, contacts, Scout/Helper link APIs, state machines, check-in, completion and reward ledger. |
| `web/` | Next.js + Tailwind + shadcn: type-or-voice Requester run, field-of-faces route, Scout and Helper pages, receipt, stage view, agent loop view. |
| `ios/` | SwiftUI Requester app (placeholder for now). Project generated from `ios/project.yml` with XcodeGen. |
| `contract/` | Generated `openapi.yaml` shared by web and iOS. Never edited by hand. |
| `agent/` | TypeScript stage/demo loop service. This is the stable default demo path; the Django backend is the fuller backend path. |
| `submission/` | Devpost, pitch, video script, runbook, test evidence, build-in-public drafts, public deployment notes (`deploy.md`). |

## Getting started

```sh
cp .env.example .env   # fill in whatever keys you have; everything starts without them
```

### Docker (whole stack, one command)

```sh
make up          # = docker compose up --build  → web :3000, backend :8000, Postgres :5432
make reset       # wipe the database and start fresh: docker compose down -v && docker compose up --build
make down        # stop, keep data
make seed        # labeled demo personas (or SEED_DEMO=true in .env for Docker); make reseed to start over
```

`make compose-smoke` proves the clean start: it copies the repo as a fresh clone would see it, copies `.env.example` to `.env`, brings the stack up on its own ports, checks that every service is healthy, the test personas are seeded, a quest can be created and run with no API keys, and the web reaches the backend, then removes everything. CI runs it on every pull request.

If a port is already in use, set `BACKEND_PORT`, `WEB_PORT` or `POSTGRES_PORT` in `.env`. In Docker the web talks to the Django backend (`ONEAWAY_BACKEND=django`); set it to `agent` with `ONEAWAY_AGENT_URL` to use the stage service instead.

The backend waits for Postgres, runs migrations, then serves Django over ASGI (uvicorn).
`GET http://localhost:8000/api/health` → `{"status":"ok","database":"ok"}`.
For phones on the same Wi-Fi, set `PUBLIC_BASE_URL` and `NEXT_PUBLIC_BACKEND_URL` in `.env` to the laptop's LAN IP.

### Without Docker

Needs [uv](https://docs.astral.sh/uv/), Node 22+, and Xcode + XcodeGen for iOS. The backend uses SQLite when `DATABASE_URL` is empty.

```sh
make install     # backend + web dependencies
make migrate     # create the local database
make backend     # http://localhost:8000/api/health -> {"status":"ok"}
                 # uses the keys in .env, so it can reach Stripe (test mode), email, SMS, search and a model.
                 # `make backend-offline` is the same server with all of those blanked.
make web         # http://localhost:3000
make test        # backend tests
make help        # everything else
```

### Stable demo smoke test

The stable stage demo is the `agent/` + `web/` path. The one-command rehearsal check boots its own agent and production web stack, then drives requester, Helper and Scout browser contexts with real clicks/taps:

```sh
(cd agent && npm ci)
(cd web && npm ci)
cd web && npm run smoke    # or `make smoke` from the repo root
```

Google Chrome must be installed. See `submission/demo-runbook.md` for the stage setup and `submission/test-evidence.md` for the evidence and risks.

## Quest rules the backend enforces

**Cancel** (Requester, `POST /api/quests/{id}/cancel`): any time before the quest is completed. Every open Scout and Helper link stops working, any check-in code dies, any reward rows are voided (the timeline says no reward was paid), and the Scout and the Helper (if they already got the link) are told. Cancelling twice does nothing more.

**Reschedule** (Requester, `POST /api/quests/{id}/reschedule`): before check-in. Change the time window, the place or the call link. If a Helper already accepted, they have to accept the new time: the quest goes back to "vouched", the Helper's same link asks again with the new details, and the meetup brief is rewritten when they accept. Only the latest time counts. The Scout and Helper are told.

**Check-in** (in person only): the Requester's screen shows a QR code and a 6-digit PIN that last 60 seconds (`CHECKIN_CODE_TTL_SECONDS`); a new code replaces the old one. Five wrong PINs (`CHECKIN_PIN_ATTEMPTS`) lock PIN entry until a fresh code. Checking in shows the two people met; it isn't proof the favor was done.

**Completion**: the Requester and the Helper each confirm the favor happened. Only then is the quest completed and the reward split written (80% Helper, 20% Scout, integer cents, simulated / Stripe test mode). Remote quests skip check-in.

**Timeouts and AI stand-ins**: every human step has a deadline (`TIMEOUT_SCOUT_S`, `TIMEOUT_HELPER_S`, `TIMEOUT_CHECKIN_S`; use 30 / 30 / 60 for the stage), fired by the `timeouts` service (`make timeouts` without Docker). With `STAND_IN_MODE=demo`, new quests get AI stand-ins: when a Scout or Helper times out, a stand-in answers through the same paths, labeled "AI stand-in" on every event, and the person's own later answer replaces it. With it off (the default), a Scout timeout asks the next Scout and a Helper timeout goes back to the Scout. When the check-in timeout passes with nobody checked in, both people get one reminder; if there's still no check-in 30 minutes after the meetup time (`CHECKIN_EXPIRE_AFTER_S`), the quest expires with no charge and no reward. Quests with stand-ins on (the demo) are only logged, so a stage timer never disturbs a meetup.

**Receipt** (`GET /api/quests/{id}/receipt`, for the Requester or with the quest's viewer token): the real path (Requester → Scout → Helper, with reroutes noted), the vouch, the evidence (check-in, both confirmations), the outcome and the split. Every step an AI stand-in handled is marked. The Helper's name and the vouch appear only once that Helper accepted, and it never carries anyone's email, phone or profile URL. A one-paragraph summary is written when the quest completes: one model call given first names and the recorded facts only. If the summary names anything not in those facts or leaves out a stand-in, a plain template is used instead.

**The live timeline stays open after the last step.** The reward split, the Stripe charge and Transfers, and the summary are written just after a quest ends, so the stream sends `end` (and polling says `done`) only once nothing new has arrived for `SSE_END_GRACE_SECONDS` (8).

**One message per person: a text if possible, else an email, else the copy link.** The Scout link and the Helper invite go by SMS when Twilio is set up and the number is in `TWILIO_VERIFIED_NUMBERS` (a trial account can only text verified numbers; `*` means any). Otherwise, or if the text fails, they go by email. If nothing can be sent, the sender's screen keeps the copy link. Texts follow the same wording rules as the emails: they name the referrer (the Scout only if they allowed it), say "Stripe test mode" next to any amount, and say when an AI stand-in sent them. The link comes last so it's never cut. Tapping "Send for me" twice within a minute sends once. Every attempt is recorded on the timeline without the address or number.

**Consent and opt-outs are re-checked, not cached.** Moving to the next Scout re-checks that the friend still allows routing. "Send for me" and every later email (cancel, reschedule) re-check the do-not-contact list. An AI stand-in's message names the Scout only if the Scout allowed being named. The ranking agent may search the web only about a contact whose Scout allowed lookups, and only with that contact's name or company in the query.

**A stand-in's step earns no share.** If an AI stand-in vouched and the Scout never replaced it, the Scout's 20% is marked withheld: it isn't given, and with Stripe on the Requester is charged only the Helper's share. A person who acts after a stand-in has taken the step over and earns the share: a Scout who writes their own vouch, or a Helper who shows up to check in and confirm. If no share is earned at all, the card hold is released instead of charged.

**The Requester sees who is being asked.** Once the Scout vouches, the timeline and receipt name the Helper (name, title, company). The vouch's own words appear when that Helper says yes. Nobody's email, phone or profile URL is ever shown.

**Bounds**: a Scout can try `MAX_HELPERS_PER_SCOUT` Helpers (2), a quest tries `MAX_SCOUTS_PER_QUEST` Scouts (3), then it expires with an honest "no one fits" message.

## Contact enrichment

When a Scout turns on "let OneAway look up public work info about my contacts" (`enrichment_allowed`), a background job builds a short, cited public **work** profile for each of their contacts, so the ranking agent reads a cache instead of searching the web for thousands of people while the Requester waits. It runs after each contact import, when the Scout turns the setting on, and on demand with `make enrich` (needs a search key, `EXA_API_KEY` or `BRAVE_SEARCH_API_KEY`, plus `OPENROUTER_API_KEY`; without them it does nothing).

Rules the code enforces:

- **Never a bare name.** It searches only with the person's name plus their company, title or work email domain, and it keeps a result only if it mentions that company or domain.
- **Work information only, from allowed sources.** People-finder, data-broker and personal social sites are blocked.
- **At most 3 searches and 2 pages per contact.** Each Scout gets at most 300 contacts, and a profile is refreshed after 30 days.
- **Sources are checked.** Every cited source must be a result the search actually found, and emails and phones are stripped.
- **A low-confidence profile (maybe a namesake) is never used as evidence when ranking.**
- **"No public work info found" is stored too**, so the same contact isn't searched again every quest.
- **Visibility.** The Scout sees the profile and its sources for their own contacts. A Requester only sees the agent's short reason.
- **Cleanup.** Turning the setting off deletes the profiles.

## Ranking history

Past results nudge ranking a little (`backend/quests/history.py`): a Scout whose picks usually end in a completed favor, or a contact who usually says yes and shows up, moves ahead of an equally good fit. They are plain counters (invited, accepted, completed) read from the record, with three rules. Only what real people did counts, so an AI stand-in's vouch or yes builds nobody's history. Test and seeded quests are left out. The nudge is always smaller than one keyword match, so it breaks ties but never outweighs fit and never turns a non-match into a match. When history is used, the reason says so with the real numbers ("Completed 2 of 3 past quests").

## Ranking eval

`make eval` scores QuestMaster's ranking against 12 labeled asks (`backend/questmaster/evals/`) over three fake Scouts with about 50 contacts each. The asks include near-miss traps:

- an investor-relations manager next to a VC partner;
- two people named Alex Chen;
- a former VC;
- a paralegal at the lawyer's firm;
- a do-not-contact VC who fits best on paper but must never be ranked.

It prints top-1 and top-3 hit rates, tool calls, latency, and any broken rule: a do-not-contact person ranked, a Helper from the wrong Scout's contacts, or evidence citing a field value the contact doesn't have.

| Mode | What runs | Where |
| -- | -- | -- |
| `MODE=fallback` (default) | The keyword ranking used when the model is down | CI |
| `MODE=scripted` | The real agent loop (tools, validation, merge), driven by a literal stand-in for the model. It checks the plumbing and the rules, not model quality | CI |
| `MODE=live` | The real model, plus web search if a search key is set | By hand before the demo |

The eval data is created inside a transaction that is always rolled back, so nothing stays in the database.

## Stripe test mode

Stripe runs in **test mode only**: the backend refuses to start with a live key (`sk_live_…`, `pk_live_…`) and refuses live-mode webhook events. Without `STRIPE_SECRET_KEY`, cash quests use the simulated ledger and nobody is asked for a card.

With a test key (`sk_test_…`), a cash quest's bounty moves like this:

1. **Hold before anyone is asked.** `POST /api/quests/{id}/payment` creates a PaymentIntent with manual capture and returns its `client_secret` for PaymentSheet (iOS) or the Payment Element (web). Until the card is held, `POST /run` and the manual Scout pick answer `402 PAYMENT_REQUIRED`, or `402 PAYMENT_DECLINED` with the card's reason. Free and perk quests skip all of this.
2. **Charge on completion.** When both people confirm, the hold is captured once (idempotency key `quest:{id}:capture`).
3. **Release on cancel or expiry.** The hold is released and nothing is charged (`quest:{id}:cancel`).
4. **Pay the Helper and the Scout.** Once the charge is captured, each share (80% / 20%, from the ledger) goes out as one Transfer to that person's connected account, tied to the charge (`source_transaction`) and keyed `quest:{id}:transfer:{role}`. Someone without an account isn't paid yet: their share shows as **unclaimed** and is sent the moment they connect. The Scout connects with `POST /api/me/payouts` (Stripe's hosted onboarding; optional, and vouching never needs it). The Helper claims from their own link once the quest is done (`POST /api/helper/{token}/claim`). Accepting and doing the favor never need Stripe, and the Helper is emailed a link to their page unless they opted out. One person has one account across roles.

The timeline shows each step (`payment_authorized`, `payment_failed`, `payment_captured`, `payment_released`, `reward_transferred`, `reward_unclaimed`, `reward_transfer_failed`), and `quest.payment.shares` labels every share for the receipt (e.g. "Helper share: $16.00 CAD · unclaimed · Stripe test mode"). Stripe's fees are absorbed by the platform in test mode, so the Helper and Scout get the full split; who pays fees is a post-hackathon decision. Stripe calls run after the commit; if Stripe is down, the `timeouts` service retries them every `STRIPE_RETRY_S` seconds with the same key.

For the stage, where the screen has no card form, set `STRIPE_DEMO_CARD=pm_card_bypassPending` and the one button holds the bounty with that test card. `STRIPE_DEMO_PAYOUTS=true` pays a Scout or Helper who hasn't connected into a pre-verified test account made on the spot (Stripe's test identity data), so both Transfers show at once. Webhooks are optional, since the backend also reads the PaymentIntent back itself.

With no Stripe account at all, `make fake-stripe` runs a small local stand-in for Stripe's API (development only; nothing reaches Stripe). Start the backend with `STRIPE_SECRET_KEY=sk_test_fake STRIPE_API_BASE=http://127.0.0.1:12111 STRIPE_DEMO_CARD=pm_card_visa` and the hold, the charge, the Helper's claim (its onboarding page is one redirect) and the Transfers all run; `npm run e2e:django` in `web/` then also checks the claim in a browser.

To receive webhooks locally:

```sh
make stripe-listen   # Stripe CLI with the key from .env, no `stripe login`; prints whsec_… → STRIPE_WEBHOOK_SECRET
```

Test cards (any future expiry, any CVC):

| Card | Test PaymentMethod | What it does |
| -- | -- | -- |
| 4000 0000 0000 0077 | `pm_card_bypassPending` | Succeeds; funds are available at once, so reward Transfers never wait |
| 4242 4242 4242 4242 | `pm_card_visa` | Succeeds |
| 4000 0000 0000 0002 | `pm_card_chargeDeclined` | Declined; the quest stays unsent |
| 4000 0000 0000 9995 | `pm_card_chargeDeclinedInsufficientFunds` | Declined for insufficient funds |
| 4000 0025 0000 3155 | | Asks for 3D Secure on the device, then succeeds |

To check the whole money path against the sandbox before a demo: `make stripe-check` runs one $20 cash quest to completion with three test people (no email, SMS or model call) and reads Stripe back: one charge for the bounty, two Transfers that add up to it, and the ledger pointing at both. With `make stripe-listen` running next to the backend, `make stripe-check WEBHOOKS=45` also waits until every Stripe event about that quest was handled by `/webhooks/stripe`. Both shares go to pre-verified test accounts made on the spot (`STRIPE_DEMO_PAYOUTS`), so the check needs Connect enabled on the Stripe account.

## Team rules

- Branch off `main` and open a PR. **Never push to `main`.** Use the branch name Linear suggests (e.g. `jimmychung84/sid-30-…`) so the PR links to the ticket.
- **No secrets in git.** Keys live in local `.env` files only; `.env.example` lists every key and who may read it. Only `NEXT_PUBLIC_*` values reach the browser, and only public ones (Supabase URL/anon key, Stripe publishable key) may use that prefix. `make check-secrets` enforces this. If a key is ever committed, rotate it.
- Don't hand-edit `contract/openapi.yaml`; regenerate it.
