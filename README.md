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
| `submission/` | Devpost, pitch, video script, runbook. |

## Getting started

Needs [uv](https://docs.astral.sh/uv/), Node 22+, and Xcode + XcodeGen for iOS.

```sh
make install     # backend + web dependencies
make migrate     # create the local database
make backend     # http://localhost:8000/api/health -> {"status":"ok"}
make web         # http://localhost:3000
make test        # backend tests
make help        # everything else
```

Docker compose (Django + Postgres + Next.js in one command) lands in SID-31; `.env.example` lands in SID-32.

## Team rules

- Branch off `main` and open a PR. **Never push to `main`.** Use the branch name Linear suggests (e.g. `jimmychung84/sid-30-…`) so the PR links to the ticket.
- **No secrets in git.** Keys live in local `.env` files only.
- Don't hand-edit `contract/openapi.yaml`; regenerate it.
