# What the web still needs from `backend/` (for Jimmy's agents)

Re-checked against `main` at `1ffdf48` (PRs #23 to #26 merged) with `make migrate seed` and `QUESTMASTER_FIXTURES=true`.
`web/` runs from Django behind `ONEAWAY_BACKEND=django` (SID-110, SID-111) and now plays a whole quest with no shell step: nothing in `backend/`, `contract/` or `ios/` was changed from the web side.

## Done on `main`, now used by the web

The first draft of this file listed these as blocking. They are in, and `web/` calls them as `contract/openapi.yaml` says:

- **Helper link API** (`GET /api/helper/<token>`, `accept`, `decline`, `opt-out`, `checkin`, `confirm`). `/h/<token>` reads the card, sends `accept` with `qualified` and `available` true, offers decline and "don't ask me again", takes the PIN (403 wrong, 423 locked, 410 expired code) and confirms. A reload resumes from `card.status`.
- **Scout link for the Requester** (`POST /api/quests/{id}/scout-link`). The requester screen shows it with a copy button while the Scout is picked; the one-button run no longer needs an email key to be completed by a person.
- **Check-in and completion**: `POST /api/quests/{id}/checkin-code` (the screen shows the PIN and renews it every 60 seconds), `POST /api/quests/{id}/confirm`, and `quest_completed` once both confirmed.
- **Stand-in labels** (SID-99): `data.stand_in` on the four events, `actor_kind: STAND_IN`.
- **Structured names**: `scout_picked.data.scout.display_name` and `ranked`, `route_accepted.data.helper.display_name`, and `quest_checked_in.data.method`. The adapter reads them instead of parsing summaries; the receipt now names the real Helper.
- Helper link and Scout link point at the web origin (`PUBLIC_BASE_URL`), and the OpenAPI entries for `events/stream` (signed `?token=`) and `NOT_SENT` are in.

Proof: `web/screenshots/django-*.png` come from one browser run (requester at 1280, Scout and Helper at 390), clicks only.

## Still missing

1. **Stand-ins are in (PR #26) but not yet shown end to end.** `STAND_IN_MODE=demo`, the step timeouts and the `stand_in` flag on `route_vouched`, `invite_sent`, `route_accepted` and `quest_accepted` are on `main`. The adapter treats a `route_accepted` with `stand_in: true` (or `actor_kind: STAND_IN`) as the AI stand-in's yes, but the web has not driven a quest through `manage.py run_timeouts` yet, so the "AI stand-in" mark and a `takeover` event (a person replacing a stand-in) are untested in the browser. Next step on our side, nothing needed from `backend/`.
2. **The Helper's name for the Requester before they accept.** `route_vouched.data.helper` carries only `title` (and `company` when known), so the screens say "Helper" until the receipt. If the Scout's `mention_allowed` is on, also send `display_name` and the vouch line there, so "Asking Runbo." can name them. Never email or phone.
3. **A page for the QR path.** `POST /api/checkin/<code>` and the Requester's QR open `PUBLIC_BASE_URL/c/<code>`, and `web/` has no `/c/<code>` page yet (the PIN path is complete). Decide whether the web serves it or the QR should open `/h/<token>` with the code attached; the Helper's phone already holds the token.
4. **After a Scout declines, a second `scout_picked` arrives.** The run screen cannot restart a step, so the adapter keeps the first Scout. Showing the second hop needs a new screen state; say if the demo should.
5. **No CORS middleware.** The web proxies through its own server so it does not need it; anything calling Django from another browser origin will fail.
