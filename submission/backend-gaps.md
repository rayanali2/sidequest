# What the web still needs from `backend/` (for Jimmy's agents)

Re-checked against `main` at `56d8d37` (PRs #23, #24, #25 merged) with `make migrate seed` and `QUESTMASTER_FIXTURES=true`.
`web/` runs from Django behind `ONEAWAY_BACKEND=django` (SID-110, SID-111) and now plays a whole quest with no shell step: nothing in `backend/`, `contract/` or `ios/` was changed from the web side.

## Done on `main`, now used by the web

The first draft of this file listed these as blocking. They are in, and `web/` calls them as `contract/openapi.yaml` says:

- **Helper link API** (`GET /api/helper/<token>`, `accept`, `decline`, `opt-out`, `checkin`, `confirm`). `/h/<token>` reads the card, sends `accept` with `qualified` and `available` true, offers decline and "don't ask me again", takes the PIN (403 wrong, 423 locked, 410 expired code) and confirms. A reload resumes from `card.status`.
- **Scout link for the Requester** (`POST /api/quests/{id}/scout-link`). The requester screen shows it with a copy button while the Scout is picked; the one-button run no longer needs an email key to be completed by a person.
- **Check-in and completion**: `POST /api/quests/{id}/checkin-code` (the screen shows the PIN and renews it every 60 seconds), `POST /api/quests/{id}/confirm`, and `quest_completed` once both confirmed.
- **Structured names**: `scout_picked.data.scout.display_name` and `ranked`, `route_accepted.data.helper.display_name`, and `quest_checked_in.data.method`. The adapter reads them instead of parsing summaries; the receipt now names the real Helper.
- Helper link and Scout link point at the web origin (`PUBLIC_BASE_URL`), and the OpenAPI entries for `events/stream` (signed `?token=`) and `NOT_SENT` are in.

Proof: `web/screenshots/django-*.png` come from one browser run (requester at 1280, Scout and Helper at 390), clicks only.

## Still missing

1. **The stand-in runner.** `STAND_IN_MODE` is in `.env.example` and `ActorKind.STAND_IN`, `Route.actor` and the Scout card's `stand_in` flag exist, but nothing reads the setting or acts when a Scout or Helper does not answer in time. The stage runbook relies on it so a demo always completes; today a Django run waits for people for as long as the quest lives. The web adapter already shows the "AI stand-in" mark when `route_accepted` arrives with `actor_kind: STAND_IN`, so it needs nothing more once the runner writes those events.
2. **The Helper's name for the Requester before they accept.** `route_vouched.data.helper` carries only `title` (and `company` when known), so the screens say "Helper" until the receipt. If the Scout's `mention_allowed` is on, also send `display_name` and the vouch line there, so "Asking Runbo." can name them. Never email or phone.
3. **A page for the QR path.** `POST /api/checkin/<code>` and the Requester's QR open `PUBLIC_BASE_URL/c/<code>`, and `web/` has no `/c/<code>` page yet (the PIN path is complete). Decide whether the web serves it or the QR should open `/h/<token>` with the code attached; the Helper's phone already holds the token.
4. **Stand-in flag on `invite_sent`.** Whether a person or a stand-in forwarded the link is not on that event (only `quest_accepted` and `route_accepted` are covered by item 1).
5. **After a Scout declines, a second `scout_picked` arrives.** The run screen cannot restart a step, so the adapter keeps the first Scout. Showing the second hop needs a new screen state; say if the demo should.
6. **No CORS middleware.** The web proxies through its own server so it does not need it; anything calling Django from another browser origin will fail.
