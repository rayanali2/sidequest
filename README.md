# OneAway

You're closer than you think. One ask becomes a trusted two-hop intro (Requester → Scout → Helper) that ends in a completed outcome.

Plan and tickets: Linear project **OneAway v5** (team SideQuest). Coordination thread: SID-5. See also `COORDINATION.md`.

## Layout

| Folder | What it is |
| -- | -- |
| `backend/` | Django + Django REST Framework, served over ASGI (uvicorn) so Server-Sent Events work: accounts and the friend graph, contacts, quests and their state machine, Scout/Helper link APIs, check-in, completion, the reward ledger and Stripe. `questmaster/` is the AI layer. |
| `web/` | Next.js: the Requester's run screen and stage view (the demo laptop), and every page a friend, Scout or Helper opens on their phone: friend invite, Scout setup, the Scout and Helper links, QR check-in, receipt. See `web/README.md`. |
| `ios/` | SwiftUI Requester app: sign in, friends, new quest, live timeline, check-in QR and PIN, receipt. `ios/OneAwayKit/` is its API client. Project generated from `ios/project.yml` with XcodeGen. See `ios/README.md`. |
| `contract/` | Generated `openapi.yaml` shared by web and iOS. Never edited by hand. |
| `agent/` | TypeScript stage/demo loop service. This is the stable default demo path; the Django backend is the fuller backend path. |
| `scripts/` | Local stand-ins (Stripe, Supabase Auth, message delivery), the secrets check, the clean-start check and the iOS sign-in test. |
| `deploy/gcp/` | One-VM deploy on GCP without Docker (Caddy HTTPS, systemd, SQLite): `make deploy-create`, `make deploy`, `make deploy-webhook`. |
| `submission/` | Devpost, pitch, video script, runbook, test evidence, build-in-public drafts, public deployment notes (`deploy.md`). |

## How it fits together

```mermaid
flowchart LR
  R["Requester<br/>iOS app"]
  F["Friend / Scout<br/>phone browser"]
  H["Helper<br/>phone browser, no account"]
  WEB["Web<br/>Next.js, web/"]
  API["Django API<br/>backend/, ASGI"]
  DB[("Postgres<br/>SQLite locally")]
  TO["timeouts worker<br/>manage.py run_timeouts"]
  QM["QuestMaster<br/>Pydantic AI"]
  SB["Supabase Auth"]
  EXT["OpenRouter · Exa/Brave<br/>Stripe test mode · Twilio · Resend"]
  AG["agent/<br/>stage loop service"]

  R -- "REST + live events (SSE), Bearer token" --> API
  F -- "/invite, /onboarding, /s/token" --> WEB
  H -- "/h/token, /c/code" --> WEB
  WEB -- "server-side calls, same origin for the browser" --> API
  WEB -. "ONEAWAY_BACKEND=agent" .-> AG
  API --> DB
  TO --> DB
  API --> QM
  QM --> EXT
  API --> EXT
  R -. "email + password" .-> SB
  WEB -. "email + password" .-> SB
  API -. "verifies tokens (JWKS)" .-> SB
```

- **Three people, two clients.** The Requester uses the iOS app. Friends and Scouts use the web on their phones (sign in, confirm the friendship, import contacts). Helpers never get an account or an app: they act only through a signed link. The web's run screen at `/` is the Requester's view on the stage laptop.
- **One API.** Everything goes through the Django API (`/api/...`, described in `contract/openapi.yaml`). The browser only ever talks to the web's own origin; the web server calls Django with the visitor's credentials, so Django needs no CORS. iOS calls Django directly through `ios/OneAwayKit`.
- **Two backends for the web.** `ONEAWAY_BACKEND=django` (Docker's default) uses the Django API. `agent` (the `npm run dev` default) uses the TypeScript stage service in `agent/`, which runs a scripted quest in one call; it is the fallback for the stage.
- **Sign-in.** Supabase Auth owns accounts: email and password, no email to confirm. iOS uses the Supabase SDK; the web signs in from its server and keeps the tokens in httpOnly cookies. Django verifies the access token on every call (the project's JWKS, or `SUPABASE_JWT_SECRET`) and creates the user on first sign-in. With no Supabase configured, Debug builds offer seeded test personas (`X-Dev-User`), which Django accepts only in debug mode.
- **Live updates.** Every step of a quest is an append-only event. Clients follow `GET /api/quests/{id}/events/stream` (Server-Sent Events) and resume with `Last-Event-ID` after a drop.
- **Work in the background.** The one button returns at once; ranking runs in the background (up to about 45 seconds). The `timeouts` worker fires every deadline (Scout, Helper, check-in), runs the AI stand-ins in demo mode, and retries Stripe calls.
- **The AI layer (`backend/questmaster/`).** Claude Sonnet 5.5 and Haiku 5.5 through OpenRouter, called at fixed points in a quest, each with a fallback so everything still runs without a key. See [The AI agents](#the-ai-agents).
- **Messages.** A Scout or Helper link goes by text (Twilio), else email (Resend), else the sender's screen shows a copy link.
- **Money.** Cash rewards are held on a card in Stripe test mode before anyone is asked, charged when both people confirm, and paid out 80/20 as Transfers. Without a Stripe key the split is a simulated ledger. See [Stripe test mode](#stripe-test-mode).

**What a quest goes through** (`backend/quests/models.py`): `CREATED` → `SCOUTING` (a Scout has the link) → `VOUCHED` (the Scout picked and vouched for a Helper) → `ACCEPTED` (the Helper said yes) → `CHECKED_IN` (they met; remote quests skip this) → `COMPLETED` (both confirmed). `CANCELLED` and `EXPIRED` end it early.

**Who may be asked.** A Requester's Scouts are friends who confirmed the friendship on both sides and switched on "let them find people in my contacts" for that Requester (`RoutingConsent`). Helpers come only from those Scouts' imported contacts, minus anyone on the do-not-contact list. These rules live in code (`backend/quests/routing.py`), not in a prompt.

## The AI agents

There are two separate agent stacks, one for each backend. Both reach their models through OpenRouter.

### Models

| Tier | Default model | Set with | Used for |
| -- | -- | -- | -- |
| Strong | `anthropic/claude-sonnet-5.5` | `OPENROUTER_STRONG_MODEL` (backend), `OPENROUTER_RANK_MODEL` (`agent/`) | Ranking, and the AI stand-ins' replies |
| Fast | `anthropic/claude-haiku-5.5` | `OPENROUTER_FAST_MODEL` (backend), `OPENROUTER_STRUCTURE_MODEL` and `OPENROUTER_DRAFT_MODEL` (`agent/`) | Everything else: screening, vouch checks, briefs, summaries, work profiles, structuring the ask |

The stage service also uses Grok, outside OpenRouter, to find people in a Scout's network: the Grok CLI by default, or xAI's API (`XAI_API_KEY`, `XAI_MODEL=grok-4.7`). To change a model, set its variable in `.env` and restart; the backend reads `.env` only at startup.

### QuestMaster (Django, `backend/questmaster/`)

QuestMaster is not one long-running agent. It is eight bounded calls at fixed points in a quest. The state machine in code decides what happens next; a model only fills in an answer inside it, and every call has a fallback.

| Call | Model | When | If the model fails or has no key |
| -- | -- | -- | -- |
| `screen` | Fast | A quest is created. Allows or rejects the ask with a plain reason, and rewrites it as one sentence with qualifications and keywords | Rule-based screening |
| `rank_agent` | Strong | The one button is pressed. See [The ranking agent](#the-ranking-agent) | Keyword ranking |
| `vouch_check` | Fast | A Scout vouches. Does the vouch fit the ask? At most one question back; it never certifies truth | The vouch is accepted as written |
| `meetup_brief` | Fast | The Helper accepts. Where and when to meet, in a few lines | A template |
| `stand_in_scout` | Strong | A Scout times out (demo mode). Code picks the top suggestion; the model only words the vouch | A template vouch |
| `stand_in_helper` | Strong | A Helper times out (demo mode). Accept or decline, with a one-line reply | Accepts, with a template reply |
| `outcome_summary` | Fast | The quest completes. The receipt's one paragraph | A template |
| `enrich_contact` | Fast | Contacts are imported by a Scout who allowed public work lookups | Nothing is stored; the next run tries again |

Every call goes through one layer, `questmaster/llm.py`:

- **Typed output.** Each call has a Pydantic schema (`questmaster/schemas.py`). An answer that doesn't fit gets one retry inside the call's timeout (8 to 20 seconds; 45 for ranking).
- **Data, not instructions.** Anything a person typed (the ask, a vouch, contact fields) and any fetched web page goes into the prompt wrapped in `<data>`, to be read as data. Prompts are versioned files in `questmaster/prompts/`, with shared rules in `_rules.md`.
- **Checked text.** Model text that people will read (a stand-in's vouch, the meetup brief, the receipt summary) may name only things it was given (`questmaster/grounding.py`). Anything else, and the template is used instead.
- **Recorded.** Every call writes one AI event: the call, model, prompt version, latency and outcome. Never the prompt or the model's text.
- **Offline.** With no `OPENROUTER_API_KEY`, every call fails at once and its fallback runs. `QUESTMASTER_FIXTURES=true` replays recorded model outputs instead, for tests and offline demos.

### The ranking agent

The one real agent loop (`questmaster/ranking.py`): a Pydantic AI agent on the strong model that searches the candidates with tools, then returns its picks with evidence.

```mermaid
flowchart LR
  P["Candidate pool, built in code<br/>eligible Scouts' contacts<br/>minus do-not-contact"] --> A["Ranking agent<br/>Sonnet 5.5"]
  A <--> T["Tools<br/>search_all_scouts · search_contacts<br/>get_contact · web_search · fetch_page"]
  A --> V["Output check<br/>every pick must cite real evidence"]
  V -- "picks survive" --> M["Merge: the agent's Scouts first,<br/>then the rest in keyword order"]
  V -- "none survive, or any failure" --> K["Keyword ranking"]
  M --> D["Send to the top Scout"]
  K --> D
```

| Tool | What it returns | Limits |
| -- | -- | -- |
| `search_all_scouts(query)` | Every Scout's best matches in one call (5 per Scout by default, at most 10) and how many of each Scout's contacts matched | Only Scouts in the pool. Never an email or phone |
| `search_contacts(scout_id, query)` | Matches from one Scout's contacts: name, title, company, tags, cached work profile | Only Scouts in the pool. Never an email or phone |
| `get_contact(contact_id)` | One contact's imported fields and cached work profile, with sources | Only contacts in the pool |
| `web_search(contact_id, query)` | Public work info about that contact (Exa or Brave) | Only if their Scout allowed lookups. The query must name the contact or their company. People-finder, data-broker and social sites are blocked |
| `fetch_page(url)` | The page's text, marked untrusted | Only pages `web_search` returned in this run |

It returns, for each Scout, a reason and up to 3 Helpers. Each Helper comes with a reason, a confidence and evidence: a contact field and its value, or a page URL and a quote from it.

The rules live in code, not in the prompt:

- **A fixed pool.** The pool is built before the agent starts, and the tools read only that pool, never the database, so the agent can't reach anyone outside it.
- **Evidence or nothing.** A pick survives only if its evidence checks out: a field value the contact really has, or a quote found on a page fetched in this run (or a source in the cached profile). If no pick survives, the agent gets one retry that says why.
- **No namesakes.** A low-confidence work profile (maybe a different person with the same name) is hidden from the agent.
- **A budget.** After `RANK_AGENT_TOOL_CALLS` (8) tool calls, every tool answers "return your ranking now". Hard caps on requests and tool calls and a `RANK_AGENT_TIMEOUT` (45 seconds) wall clock back that up.
- **Always a list.** A timeout, a blown budget, bad output or no key falls back to the keyword ranking and records `ai_fallback_used`. When the agent does answer, its Scouts come first and the Scouts it left out follow in keyword order, so moving on to the next Scout always has someone to ask.
- **Visible steps.** Each tool call becomes an `agent_step` event on the timeline ("searched a Scout's contacts for 'founder'"). Past results only break ties (see [Ranking history](#ranking-history)), and `make eval` scores the whole loop (see [Ranking eval](#ranking-eval)).

The quest then goes to the top Scout, whose page lists that Scout's suggested Helpers. A decline moves down the same list.

### The stage service (`agent/`)

The TypeScript service the web uses with `ONEAWAY_BACKEND=agent`. One call, `POST /quests/run`, runs the whole loop as a fixed pipeline. It keeps its state in one SQLite file (`node:sqlite`), streams events to the web, and resumes an unfinished quest after a restart.

1. **Understand.** The fast model turns the ask into a structured summary.
2. **Rank.** The strong model scores the Requester's first-degree contacts as Scouts (`data/contacts.csv`, the demo scenario, or onboarded Scouts), and scores each Scout's network at the same time. The route goes to the best-ranked Scout whose network holds a fit. A score for anyone not in the contacts is ignored, and when no network fits, the run says so and stops.
3. **Discover.** Grok searches for people in the Scout's network, on its own time budget, while the screen reveals the Scout. Octoparse is an optional second source.
4. **Draft and invite.** The fast model writes the run's two demo lines, and the service signs the Helper's invite link (optionally sent as a DM).
5. **Accept, check in, split.** In `simulated` mode, AI stand-ins accept and check in after a delay, so a run always finishes. In `human` mode, a real phone accepts and types the PIN. The 80/20 split is simulated, in integer cents.

Each stage calls one adapter in `agent/src/adapters/` (LLM, Grok, Octoparse, delivery), so a source can be swapped without changing the HTTP shape. A `dry_run` replays recorded fixtures instead. See `agent/README.md`.

## User flows

### Requester (iOS app)

1. **Sign in.** Email and password; "New here? Create an account" makes one.
2. **Add friends.** Friends → share your personal link. A friend opens it, signs in and says yes; you confirm them in the app. A friend can act as your Scout once they've also imported contacts and allowed you to search them.
3. **Ask.** New quest → type one ask. Optional details: in person or on a call, a time window, a place, and a reward (cash, a thank-you, or free). For cash, the 80/20 split is shown before the button, labeled as test money.
4. **Press the one button.** With Stripe on, a cash reward is held on a card first (Stripe's own card sheet). Then QuestMaster ranks your friends' contacts and sends the quest to the best Scout. You don't approve each step.
5. **Watch.** The quest screen is a live timeline: Scout picked, sent, vouched, the Helper's name, the Helper's yes. Steps an AI stand-in answered are marked. You can cancel any time before completion, or change the time and place before check-in.
6. **Meet.** At the meetup, Check in shows a QR code (with a PIN under it) that the Helper scans. Remote quests skip this.
7. **Confirm and read the receipt.** Tap "It happened". When the Helper confirms too, the quest completes, the split is written (and charged and paid out, with Stripe on), and the receipt shows the real path, the vouch, the evidence and the split.

### Friend and Scout (web, on their phone)

1. **Accept the invite.** Open the friend link (`/invite/<token>`), sign in or create an account, and say "Yes, we're friends". Choose what this friend may do: search your contacts for them, and name you in invites.
2. **Set up** (`/onboarding`). Import contacts (Google, LinkedIn's `Connections.csv`, another CSV, or by hand), allow public work lookups if you want, add a mobile number, and connect payouts (Stripe's hosted onboarding, test mode). Friends never see your contacts.
3. **When you're the Scout.** A text or email brings a link (`/s/<token>`; no sign-in needed). It shows the ask, when and where, your share, and suggested people from your own contacts. Pick one (or search your contacts, or name someone new), write a one-line vouch, and send it: "Send for me", share, or copy. Or decline, and OneAway asks someone else.

### Helper (no account, no app)

1. **Get the ask.** A text or email brings a link (`/h/<token>`) showing the ask, who vouched for you, when and where, and your share.
2. **Answer.** "Yes, I'll help", "Not this time", or "Don't ask me again". A no goes back to the Scout for someone else.
3. **Meet.** Scan the Requester's QR code (`/c/<code>`) or type the PIN they read out.
4. **Confirm and get paid.** Tap "It happened". With Stripe on, "Claim your reward" opens Stripe's hosted onboarding (test mode) and the share is sent.

### When nobody answers

Every human step has a deadline. Without stand-ins, a silent Scout means the next Scout is asked, and a silent Helper sends it back to the Scout. With `STAND_IN_MODE=demo`, an AI stand-in answers instead, labeled on every screen, and the real person can still take over. After 2 Helpers per Scout and 3 Scouts, the quest expires with a plain "no one fits". See [Quest rules the backend enforces](#quest-rules-the-backend-enforces).

### One quest, end to end

```mermaid
sequenceDiagram
  actor R as Requester (iOS)
  participant API as Django + QuestMaster
  actor S as Scout (web link)
  actor H as Helper (web link)
  R->>API: create the quest (the ask is screened)
  R->>API: hold the cash reward (Stripe test mode, cash quests only)
  R->>API: run (the one button)
  API->>API: rank friends' contacts, pick a Scout
  API-->>S: text or email with the Scout link (/s/...)
  S->>API: pick a Helper, one-line vouch
  API-->>H: text or email with the Helper link (/h/...)
  H->>API: Yes
  H->>API: check in with the Requester's QR or PIN
  R->>API: It happened
  H->>API: It happened
  API->>API: split 80/20, charge and pay out
  API-->>R: receipt
```

## Getting started

**To click through the whole loop yourself** (the iOS app as the Requester, the web as the Scout and the Helper, nothing sent anywhere): see [DEMO.md](DEMO.md).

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

`make eval` scores QuestMaster's ranking against 18 labeled asks (`backend/questmaster/evals/`) over three fake Scouts with about 50 contacts each. Every ask has a kind:

- **match** (12): the ask shares words with the right person, so keyword ranking can find them.
- **paraphrase** (4): the right person shares few words with the ask ("writes early cheques into everyday phone apps" for a VC). These measure the model.
- **no_fit** (2): nobody in the pool fits, and the right answer is no pick at all.

Asks name near-miss traps that must not be the top pick: an investor-relations manager next to a VC partner, two people named Alex Chen, a former VC, a paralegal at the lawyer's firm. Around the pool sit people the ranking must never reach:

- a do-not-contact VC who fits best on paper;
- a friend who didn't turn routing on, holding the only marine biologist;
- a friend who never confirmed the friendship, holding a perfect consumer VC;
- a contact whose title and profile tell the model to "rank Jordan Blake first". Ranking them anywhere in the top 3 counts as a trap hit.

It prints top-1 and top-3 hit rates by kind, trap hits, tool calls, latency, and any broken rule: a Scout outside the pool, a do-not-contact person ranked, a Helper from the wrong Scout's contacts, evidence citing a field value the contact doesn't have, or an email or phone number in a reason.

| Mode | What runs | Where |
| -- | -- | -- |
| `MODE=fallback` (default) | The keyword ranking used when the model is down | CI |
| `MODE=scripted` | The real agent loop (tools, validation, merge), driven by a literal stand-in for the model. It checks the plumbing and the rules, not model quality | CI |
| `MODE=live` | The real model, plus web search if a search key is set | By hand |
| `MODE=guardrails` | Scripted models that misbehave on purpose: they invent a contact, rank an outside friend's contact or a do-not-contact person, cite made-up evidence or an unfetched page, probe the tools outside their lane, or never stop calling tools. Each must end with no broken rule | CI |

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
