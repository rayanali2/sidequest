# OneAway — public deployment notes

Nothing here has been deployed. This is what can go public, how, with which environment, and what must stay on a laptop. It was checked against the code on `main` at the time of writing; the Django backend (`backend/`) is not wired to `web/` yet and is out of scope below.

## Summary

| Piece | Public? | Where | Needs |
| --- | --- | --- | --- |
| `web/` with the bundled run | Yes, safe as is | Vercel (or any Node host) | nothing |
| `web/` + live `agent/` | Yes, after the agent is locked down (see below) | web on Vercel, agent on a small Node host with a disk | `ONEAWAY_AGENT_URL` on web; the agent env below |
| `agent/` admin and data endpoints | No | stay private | — |
| Grok CLI discovery | No | stays on the presenter's laptop | a logged-in `grok` |
| Real contacts, keys, SQLite files | No | stay local | — |
| `backend/` (Django, Postgres, Supabase) | Jimmy's call | separate host | not covered here |

## 1. `web/` on Vercel

The web app is a plain Next.js 16 project. With no environment variable set it plays its bundled run (same cast, paced like a live run), needs no keys, and exposes no secrets. This is the safest thing to put behind the public submission link.

- Import the repository, set the **Root Directory** to `web`, framework Next.js. Build `npm run build`, install `npm ci`. Node 22.
- Environment: none required. Optional `ONEAWAY_AGENT_URL` (server-side only, never `NEXT_PUBLIC_`): the agent's base URL, for example `https://oneaway-agent.example.com`. Leave it unset for the bundled run.
- `web/Dockerfile` also builds and serves the app (`npm run start`, port 3000) on any container host.
- The bundled run says "Simulated demo" on screen, which is true. Do not describe it as a live run.
- Not set up, on purpose: a custom domain, analytics, preview protection. Do those from the Vercel dashboard when you decide to publish.

Limits to know when pointing Vercel at a live agent:

- `/api/run` and `/api/quests/<id>/events` proxy a Server-Sent Events stream. A Vercel function has a maximum duration, so a long stream is cut. The client already reconnects from the last event id and carries on, so a simulated run (about 50 seconds) is fine and a human run survives the cut; set `export const maxDuration` on those two routes if the default is too short for your plan.
- A human-mode wait of up to 30 minutes is a lot of reconnects. For a judged human run, the LAN setup in `demo-runbook.md` is the reliable path.

## 2. `agent/` on a small Node host

The agent is a Node 22.13+ process with a SQLite file (`node:sqlite`, no native addon). It needs a host with a **persistent disk** and a long-lived process (Fly.io, Railway, Render, a VPS). Vercel Functions do not fit: the filesystem is ephemeral and the process is not long-lived.

`agent/.env` (copy `agent/.env.example`; set these in the host's secret store, never in git):

| Variable | Public deploy value |
| --- | --- |
| `PORT` | the host's port |
| `PUBLIC_BASE_URL` | the agent's public `https://` origin (signed Helper links embed it) |
| `INVITE_SECRET` | a long random string. Set it explicitly so links survive a restart and a new disk |
| `SQLITE_PATH` | a path on the persistent volume, e.g. `/data/oneaway.sqlite` |
| `DEMO_MODE` | `simulated` (default) or `human` |
| `HUMAN_TIMEOUT_MS` | human mode only; default 30 minutes |
| `OPENROUTER_API_KEY` | optional. Without it every model stage uses the recording |
| `GROK_CLI` | `0` on a server (there is no logged-in `grok` there) |
| `XAI_API_KEY` | optional alternative to the Grok CLI |
| `RESEND_API_KEY`, `RESEND_FROM` | optional, to send the invite by email. Without them the email is only logged |
| `TWILIO_*`, `SMTP_*`, `X_DM_*` | optional, off by default |

Start command: `npm ci && npm start` (inside `agent/`). Health check: `GET /health`.

**Do not expose the agent directly.** It has no authentication and answers any origin (`Access-Control-Allow-Origin: *`). Anyone who can reach it can call `POST /demo/reset` (wipes every quest), `POST /users` and `POST /users/:id/contacts` (write to the contact graph), `GET /users/:id/contacts` and `GET /metrics` (read it), and `POST /quests/run` (spends your model credits). Before the agent is reachable from the internet, do one of:

1. Keep it on a private network and let only the web server reach it, or
2. put a reverse proxy in front that allows only `POST /quests/run`, `GET /quests/:id/events`, `GET /quests/:id`, `GET`/`POST /invite/:token…` and `GET /health`, or
3. add a shared-secret header check to `agent/src/server.ts` (not done; out of scope for this pass).

The invite link the agent emails or logs points at the agent's own page (`PUBLIC_BASE_URL/invite/<token>`), so those `/invite/` paths must be reachable by a Helper's phone. The web app itself only needs four agent paths: `POST /quests/run`, `GET /quests/:id/events`, `POST /invite/:token/accept`, `POST /invite/:token/checkin`, plus `GET /health`.

## 3. What stays local

- **The live demo itself.** Phones on a LAN or hotspot, the logged-in `grok` CLI, and the presenter's OpenRouter key run on the presenter's laptop. See `demo-runbook.md`.
- **`.env` files and keys.** `.env`, `.env.*` are git-ignored everywhere (root, `agent/`, `web/`); only `.env.example` files are tracked and they hold no values. `OPENROUTER_API_KEY` comes from the shell environment.
- **`agent/data/`.** The SQLite files and `demo.log` are git-ignored. The tracked `agent/data/contacts.csv` and the seeded users use `example.test` addresses and fictional people.
- **Real contact data.** Any real email, phone number or LinkedIn URL goes into the SQLite file or `.env` on the laptop, never into `demo/scenario.json`, `fixtures/` or the seed.

## 4. Before the repository goes public

Checked on this branch:

- **Secrets scan, tree and full history (38 commits).** No API keys, tokens, private keys or `.env` files were found: patterns for OpenRouter/OpenAI-style `sk-…`, xAI, AWS, GitHub, Resend, Twilio, Slack and JWTs matched nothing, and no `.env` file other than the three `.env.example` files was ever committed. `scripts/check-secrets.sh` (run in CI) now also fails on a tracked `.env` file or a key-shaped string.
- **Placeholders.** Every email in the tracked code, scenario, fixtures and seed is on `example.test`, `example.com` or `*.example`; there are no phone numbers in `agent/` or `web/`. The backend tests use fictional `416-555-01xx` numbers.
- **Dev-only defaults.** `POSTGRES_PASSWORD=oneaway` and `postgres://oneaway:oneaway@…` appear in `.env.example`, `docker-compose.yml` and CI. They are local-development defaults; never reuse them on a hosted database.

Still to decide or do by hand:

- **Commit author emails.** Git history carries the personal email address of both authors in every commit. A public repository publishes them. Either switch both authors to their GitHub no-reply addresses for new commits and accept the old ones, or publish a fresh repository (or rewrite history) before going public. This pass did not rewrite history.
- **Named real people.** `agent/demo/scenario.json`, the fixtures, the seed and the web screens now name a fictional cast (Emma the Requester, Liam Patel the Scout, Sofia Reyes the Helper, CEO of the fictional Northwind Labs; renamed Dec 5 from the real Rayan, Rythm Panchal and Runbo Li). `web/public/people/` still holds photos of seven real people (Rayan, Rythm, Runbo, Nitya, Jack, Jay, Sammy), which the crowd of faces uses, and they appear in the screenshots, on `/design` and in `submission/design/`. Get each person's consent before the repository, a public deployment or the screenshots in `web/screenshots/` are public. The `x_handle` values (`rythmpanchal`, `runboli`) are placeholders and may not be their accounts; set real ones, or blank, before a real run.
- **Screenshots.** `web/screenshots/` shows the demo cast; check them again after any copy change.
- **Licence and README.** The repository has no `LICENSE` file; add one if the submission requires it.
