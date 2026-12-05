# OneAway

You're closer than you think. One ask becomes a trusted two-hop intro (Requester → Scout → Helper) that ends in a completed outcome.

Plan and tickets: Linear project **OneAway v5** (team SideQuest). Coordination thread: SID-5. See also `COORDINATION.md`.

## Layout

| Folder | What it is |
| -- | -- |
| `backend/` | Django + Django REST Framework, served over ASGI (uvicorn) so Server-Sent Events work. Source of truth for state, money and the API. |
| `web/` | Next.js + Tailwind + shadcn: Scout pages, Helper page, receipt, stage view, Requester web fallback. |
| `ios/` | SwiftUI Requester app (placeholder for now). Project generated from `ios/project.yml` with XcodeGen. |
| `contract/` | Generated `openapi.yaml` shared by web and iOS. Never edited by hand. |
| `agent/` | Earlier TypeScript loop service. Kept until the port inventory (SID-27) maps it onto `backend/`. |
| `submission/` | Devpost, pitch, video script, runbook, public deployment notes (`deploy.md`). |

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

The backend waits for Postgres, runs migrations, then serves Django over ASGI (uvicorn).
`GET http://localhost:8000/api/health` → `{"status":"ok","database":"ok"}`.
For phones on the same Wi-Fi, set `PUBLIC_BASE_URL` and `NEXT_PUBLIC_BACKEND_URL` in `.env` to the laptop's LAN IP.

### Without Docker

Needs [uv](https://docs.astral.sh/uv/), Node 22+, and Xcode + XcodeGen for iOS. The backend uses SQLite when `DATABASE_URL` is empty.

```sh
make install     # backend + web dependencies
make migrate     # create the local database
make backend     # http://localhost:8000/api/health -> {"status":"ok"}
make web         # http://localhost:3000
make test        # backend tests
make help        # everything else
```


## Team rules

- Branch off `main` and open a PR. **Never push to `main`.** Use the branch name Linear suggests (e.g. `jimmychung84/sid-30-…`) so the PR links to the ticket.
- **No secrets in git.** Keys live in local `.env` files only; `.env.example` lists every key and who may read it. Only `NEXT_PUBLIC_*` values reach the browser, and only public ones (Supabase URL/anon key, Stripe publishable key) may use that prefix. `make check-secrets` enforces this. If a key is ever committed, rotate it.
- Don't hand-edit `contract/openapi.yaml`; regenerate it.
