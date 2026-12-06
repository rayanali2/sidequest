# OneAway

You're closer than you think.

This service runs one quest from a single call.
The requester does not approve each stage.
`POST /quests/run` structures the ask, ranks a Scout, discovers a Helper, writes a signed invite, and hands the link back.
In the preset demo, models play the Scout and the Helper as well, with a short pause so a phone can still accept first.
Check-in uses a PIN.
The reward split is simulated integer cents.

Node 22.13 or newer is required.
The service uses the built-in `node:sqlite` module so there is no native addon.
The brief's floor was Node 20, and this build uses the newer runtime that ships SQLite.

## Run

```bash
cd agent
npm install
cp .env.example .env
npm run demo
```

`npm run demo` checks `demo/scenario.json`, listens on `0.0.0.0`, runs that scenario, and prints the LAN URL plus a terminal QR code for the helper invite.
The preset cast is Emma asking for an intro to a CEO, friend Liam Patel as the Scout, and Sofia Reyes (CEO, Northwind Labs) as the Helper. Liam works at Northwind Labs too.
Edit those names in the scenario before you show it.
After the invite is up, the models wait `SIM_DELAY_MS` (default 3 seconds), then accept, wait `SIM_CHECKIN_MS` (default 4 seconds) and check in. A phone that accepts ends the wait at once and becomes the Helper: the model does not check in for it, and the run waits for the phone's PIN (a quest whose phone never checks in expires after `HUMAN_TIMEOUT_MS`). A phone that has only opened the link (`POST /invite/:token/open`) gets `SIM_OPEN_GRACE_MS` (default 20000) more before the model answers.
`npm start` serves the same API and does not auto-run the scenario.
A `POST /quests/run` on that server still uses the scenario cast and plays through.
The default port is 8787.

### Demo mode: simulated or human

`DEMO_MODE=simulated` (the default) is everything above: AI stand-ins accept and check in so a run always ends at the receipt.
`DEMO_MODE=human` is the genuine flow. No stand-in ever accepts or checks in. The quest waits in `NOMINATED` until a real phone accepts the Helper link, then in `ACCEPTED` until the Helper enters the PIN the requester reads out (`POST /invite/:token/accept`, then `POST /invite/:token/checkin`, the same calls the web Helper page makes).
Each wait may last `HUMAN_TIMEOUT_MS` (default 30 minutes). After that the quest ends as `EXPIRED` with an `expire` event, and nothing is completed on anyone's behalf.
The reward split is still simulated money in both modes.
`GET /health` reports the mode, and the `invite` event carries it.

```bash
DEMO_MODE=human PUBLIC_BASE_URL=http://LAN_IP:8787 npm run demo
```

OpenRouter (`OPENROUTER_API_KEY`, `https://openrouter.ai/api/v1`) structures the ask and drafts the two demo lines on the fast model, and ranks on the strong model (it always reasons, so it is too slow for the two short lines).
Discovery calls the logged-in `grok` CLI (`grok -p`, `--json-schema`, `--permission-mode dontAsk`).
Each OpenRouter stage has a 6 second timeout. The Grok CLI needs a session start plus a web search, so it has its own 30 second budget (`GROK_TIMEOUT_MS`) and starts as soon as its inputs are known, beside the rest of the run instead of in front of it. Before a run the agent makes one 1.5 second probe of OpenRouter; if that fails, every model stage goes straight to the recording.
On a timeout or error the stage uses `fixtures/discovery.json` or the scenario script, and the quest event looks like a normal result.
The fallback line is written to `data/demo.log` and stderr, not to the event stream.
`npm run record-demo` refreshes that fixture. See `DEMO.md`.
Octoparse stays in the repo and stays off unless `OCTOPARSE_ENABLED=1`.
`npm run dry-run` replays `fixtures/discovery.json` and prints one JSON event per line.
That fixture is recorded rehearsal data.
Every event from a dry run has `"replay": true` and a summary that starts with `Replay.`
A model score for a name outside the contact list or the provider payload is ignored.
The demo Helper is Sofia Reyes from `demo/scenario.json`, which you can edit.

```bash
npm run dry-run
npx tsx src/index.ts run --text "Need a camera operator" --place "King West, Toronto" --time "Saturday 2pm" --reward 20 --currency CAD
npx tsx src/index.ts run --dry-run --reward 20 --text "Need a camera operator" --place "Toronto" --time "Saturday 2pm"
```

`npm run demo:reset` clears every quest, event and ledger row and the fallback log, on a running agent or on the file. The cast stays, except people added by hand from the web's `/meet` page (contacts tagged `in-room`), who are taken out too.

**People in the room.** A contact may carry a `vouch` (one line, at most 280 characters) and the tag `in-room`. When the chosen Helper has a vouch, the invite carries it word for word as "Scout: line" (`vouch_by: "scout"` on the invite event) and no model writes it; the note to the Helper is still drafted. When the Helper is tagged `in-room`, no stand-in is started and the invite event says `mode: "human"`: only that person's phone accepts and checks in. `GET /in-room` lists them and the Scouts they can join; `POST /users/:id/contacts` adds one (`tags: ["in-room"]`, `vouch`); `DELETE /users/:id/contacts/:contactId` removes one.

`npm test` runs the state machine, the 80/20 split, invite expiry, the atomic accept, a dry-run through HTTP, and an end-to-end test (`npm run test:e2e` alone).
The end-to-end test boots the real agent on a free port with a temporary database and no keys, runs one quest in each mode, drives the human-mode accept and PIN check-in over HTTP like a phone, checks that nothing completes by itself, that a dropped event stream resumes from `Last-Event-ID`, that an unanswered quest expires, and that the quest reaches `COMPLETED` with a 1600 / 400 cent split.

## Environment

Copy `.env.example` to `.env`.
The process environment wins over `.env`.
Do not commit `.env`.

| Variable | Role |
| --- | --- |
| `OPENROUTER_API_KEY` | OpenRouter key for structuring, ranking, and drafted replies. Never commit it. |
| `OPENROUTER_BASE_URL` | Defaults to `https://openrouter.ai/api/v1`. |
| `OPENROUTER_STRUCTURE_MODEL` | Fast model. Default `anthropic/claude-haiku-5.5`. |
| `OPENROUTER_RANK_MODEL` | Strong model for ranking. Default `anthropic/claude-sonnet-5.5`. |
| `OPENROUTER_DRAFT_MODEL` | Writes the Scout vouch and Helper line. Default is the structure model. Pick one that can run without mandatory reasoning. |
| `SIM_DELAY_MS` | The accept window: how long a real Helper has before the model accepts for them. Default 3000. |
| `SIM_OPEN_GRACE_MS` | Extra accept time, only while a phone has opened the Helper link. Default 20000. |
| `SIM_CHECKIN_MS` | Pause between the accept and the simulated PIN check-in. Default 4000. |
| `REVEAL_MS` | Hold after the Scout and after the Helper are named, so the room can read who was found. Default 3400. |
| `XAI_API_KEY` | Optional API path when `GROK_CLI=0` or the CLI errors before the fixture is used. |
| `XAI_MODEL` | Defaults to `grok-4.7`. |
| `XAI_BASE_URL` | Defaults to `https://api.x.ai/v1`. |
| `OCTOPARSE_USERNAME` | Octoparse OpenAPI login. |
| `OCTOPARSE_PASSWORD` | Octoparse OpenAPI login. |
| `OCTOPARSE_TASK_ID` | Cloud extraction task to start, poll, and read. |
| `OCTOPARSE_BASE_URL` | Defaults to `https://openapi.octoparse.com`. |
| `X_DM_ACCESS_TOKEN` | Optional user token with `dm.write`. |
| `X_DM_RECIPIENT_ID` | Optional X user id when the helper row has none. |
| `INVITE_SECRET` | HMAC key for invite links. A key is stored in SQLite when this is empty. |
| `INVITE_TTL_SECONDS` | Invite lifetime. Default is 172800 (48 hours). |
| `PUBLIC_BASE_URL` | Origin used in the helper link. |
| `PORT` | HTTP port. Default is 8787. |
| `SQLITE_PATH` | SQLite file. Default is `data/oneaway.sqlite`. |
| `GROK_BIN` | Grok CLI binary. Default is `grok`. |
| `GROK_CLI` | Set to `0` to skip the CLI and use `XAI_API_KEY` only. |
| `STAGE_TIMEOUT_MS` | OpenRouter stage budget. Default is 6000. |
| `GROK_TIMEOUT_MS` | Grok CLI budget. Default is 30000. |
| `OCTOPARSE_ENABLED` | Set to `1` to call Octoparse. Default is off. |
| `SCENARIO_PATH` | Preset scenario. Default is `demo/scenario.json`. |
| `PRESETS_PATH` | The stage asks and their recorded scores. Default is `demo/presets.json`. The live model ranks first; a failed or slow call falls back to the recorded scores of the matching ask, so the same route appears. |
| `MATCH_THRESHOLD` | A Helper scoring under this (0 to 100) is no match: the run ends on "Nobody one away yet." with no invite and no charge. Default 35. |
| `DEMO_LOG_PATH` | Server fallback log. Default is `data/demo.log`. |
| `CONTACTS_PATH` | CSV or JSON contact file. Default is `data/contacts.csv`. |
| `DRY_RUN_FIXTURE` | Recorded provider payload. Default is `fixtures/discovery.json`. |

OpenRouter is an OpenAI-compatible `POST /chat/completions` call.
The key is read from the environment only.
Structuring uses the fast model.
Ranking and the Scout/Helper lines use the strong model.
The demo Grok adapter is the `grok` CLI on this machine, already logged in at grok.com.
Discovery leaves web search on.
The CLI is started with `--permission-mode dontAsk` and `--always-approve`, so the run does not stop for a tool prompt.
If `XAI_API_KEY` is set and the CLI fails, that stage tries `POST /v1/chat/completions` before the fixture.
Octoparse, when enabled, logs in at `/token`, starts `/cloudextraction/start`, polls `/cloudextraction/statuses`, and reads `/data/all`.
A missing DM token or a disabled Octoparse adapter does not stop the run.
The X DM adapter calls `POST /2/dm_conversations/with/:id/messages` only when a token and a recipient exist.
The link is always in the `invite` event, whether or not the DM sends.

## Contacts

`demo/scenario.json` is the preset the demo runs.
Requester, ask, contacts, `scout_x_handle`, `helper`, and the `script` lines are plain JSON.
`data/contacts.csv` is the first-degree file used when a run does not pass that scenario.
Columns are `name, role, company, notes, profile_url, channel`.
A `.json` file may be a JSON array of those same fields.
Replace the sample rows with a real export before a live demo.
Ranking can only choose a Scout from this file.
A model score for any other name is ignored.

## State

One SQLite file holds quests, events, and the ledger.
A restart keeps the rows.
On boot the server resumes a quest left in `CREATED`, `SCOUTING`, or `CHECKED_IN`.

`CREATED` to `SCOUTING` to `NOMINATED` to `ACCEPTED` to `CHECKED_IN` to `COMPLETED`.
`CREATED` or `SCOUTING` may go to `CANCELLED`.
`NOMINATED` may go to `ACCEPTED`, `EXPIRED`, or `CANCELLED`.
`ACCEPTED` or `CHECKED_IN` may go to `CANCELLED`.
`COMPLETED`, `CANCELLED`, and `EXPIRED` stop.

The reward example is $20, stored as 2000 cents.
The helper receives 80 percent and the scout 20 percent.
`splitCents(2000)` is 1600 and 400.
Leftover cents stay with the helper.
Ledger rows set `simulated` to true.
No card is charged.

## HTTP

`POST /quests/run`

```json
{
  "text": "Need a camera operator for a 2 hour shoot",
  "place": "King West, Toronto",
  "time": "Saturday 2pm",
  "reward": 20,
  "currency": "CAD",
  "dry_run": false
}
```

`reward` is major units.
`20` becomes 2000 cents.
`currency` defaults to `CAD`.
The response is `202` with `id`, `status`, `replay`, and `events_url`.
The pipeline keeps going after that response.
There is no approval call between stages.

`GET /quests/:id` returns the quest, the chosen people, the invite URL, the PIN, the planned split, and any ledger rows.
`GET /quests/:id/events` is Server-Sent Events.
`POST /quests/:id/checkin` with `{ "pin": "123456" }` checks in and posts the split.
`POST /quests/:id/cancel` cancels when the state machine allows it.
`GET /health` returns `{ "ok": true }`.
`GET /metrics` returns one row per quest: `time_to_scout_ms`, `time_to_accept_ms`, and `time_to_complete_ms`, from the SQLite timestamps. A missing beat is `null`. It also returns `calls`: every model and tool call (OpenRouter, Grok, delivery, Stripe, ElevenLabs) grouped by name with count, live and recorded counts, errors, and p50, p95, mean and max latency of the live ones, plus the last 60 calls. Each quest row adds `model_calls`, `tool_calls` and `model_ms`.

`POST /voice {"text"}` returns `audio/mpeg` from ElevenLabs when `ELEVENLABS_API_KEY` is set, and `204` otherwise or on any failure, so the browser speaks the line itself. `POST /quests/run` needs only `text`: place, time and reward are read from what was said (`src/ask.ts`) and default to Toronto, this week and 20 CAD.
`GET /users` lists onboarded users.
`POST /users` with `{ "name", "email", "phone", "linkedin_url" }` adds one.
`GET /users/:id/contacts` lists that user's imported contacts.
`POST /users/:id/contacts` imports a JSON array or `text/csv`.
CSV columns are `name, role, company, notes, email, phone, linkedin_url, tags, profile_url, x_handle`.
Tags in a CSV cell are separated with `|`.

The demo seeds Emma and Liam Patel as onboarded users.
Emma's contacts include Liam.
Liam's contacts include Sofia Reyes, the CEO of Northwind Labs, with a placeholder email.
An older database with the previous cast is migrated on boot: the seeded rows are replaced and quests are kept.
Hop one ranks Emma's onboarded contacts and picks the Scout.
Hop two ranks that Scout's own contacts and picks the Helper.
Grok only adds a public profile for the Helper.
The email, SMS, or LinkedIn message introduces Emma through the Scout and includes the accept link.
With no Resend, SMTP, or Twilio key, the composed email is logged on the delivery event and the Scout is notified on a `notify` event.
`GET /invite/:token` is the zero-install helper page.
`POST /invite/:token/accept` locks the quest.
A second accept gets `409`.
An expired invite gets `410` and the quest becomes `EXPIRED`.
Send `Accept: application/json` on the invite posts when you want JSON instead of a redirect.

CORS allows any origin so a separate UI can call this process.

## Event schema

Each step is one SSE message.
The event name is `step`.
`id:` is the numeric event id, and `Last-Event-ID` resumes after it.

```json
{
  "id": 1,
  "quest_id": "q_ab12cd34ef567890",
  "stage": "discover",
  "summary": "Grok search returned 1 candidate.",
  "evidence": { "adapter": "grok", "available": true, "evidence": {} },
  "replay": false,
  "at": "2026-12-05T18:00:00.000Z"
}
```

`stage` is one of `structure`, `scouts`, `discover`, `helpers`, `invite`, `delivery`, `notify`, `accept`, `checkin`, `reward`, `cancel`, `error`.
`summary` is the line to show in the UI.
`evidence` is the provider payload, the contact rows that were scored, or the reason an adapter was skipped.
`replay` is true for the whole quest when the run used the fixture.
A dry-run summary is prefixed with `Replay.`

When the quest reaches `COMPLETED`, `CANCELLED`, `EXPIRED`, or a stalled discovery, the stream sends `event: end` and closes.
While the quest is `NOMINATED` or `ACCEPTED` the stream stays open so accept and check-in show up on the same run.
Comment lines that start with `:` are keep-alives.

The `invite` evidence carries `link`, `pin`, `expires_at`, `helper`, `scout`, and `split`.
The UI can animate from `summary` alone and open `evidence` when it needs the link or the PIN.

`GET /quests/:id` uses this shape.

```json
{
  "id": "q_ab12cd34ef567890",
  "status": "NOMINATED",
  "waiting": "accept",
  "replay": false,
  "ask": { "text": "...", "summary": "...", "place": "...", "time": "..." },
  "reward": {
    "total_cents": 2000,
    "currency": "CAD",
    "helper_cents": 1600,
    "scout_cents": 400,
    "simulated": true
  },
  "scout": { "name": "Maya Chen", "source": "contacts" },
  "helper": { "name": "Jordan Lee", "source": "grok" },
  "invite_url": "http://127.0.0.1:8787/invite/...",
  "pin": "042819",
  "expires_at": "2026-12-07T18:00:00.000Z",
  "ledger": [],
  "events_url": "/quests/q_ab12cd34ef567890/events"
}
```

`waiting` is `run`, `accept`, `checkin`, `reward`, or `null`.
`null` means the autonomous portion stopped or the quest is terminal.
A stalled run stays `SCOUTING` with `waiting: null` and a `helpers` or `discover` event that says no candidate came back.

## Swap points

Stages live in `src/pipeline.ts` and call one adapter each.
`src/adapters/llm.ts` structures and scores.
`src/adapters/grok.ts` searches.
`src/adapters/octoparse.ts` runs the cloud task.
`src/adapters/delivery.ts` sends the optional DM.
`src/adapters/fixture.ts` is the dry-run stand-in for Grok, Octoparse, and the LLM scores.
Replace a file without changing the HTTP shape.
