# What the web still needs from `backend/` (for Jimmy's agents)

Re-checked against `main` at `8644edf` (PRs #23 to #28 merged) with `make migrate seed` and `QUESTMASTER_FIXTURES=true`.
`web/` runs from Django behind `ONEAWAY_BACKEND=django` (SID-110, SID-111) and now plays a whole quest with no shell step: nothing in `backend/`, `contract/` or `ios/` was changed from the web side.

## Done on `main`, now used by the web

The first draft of this file listed these as blocking. They are in, and `web/` calls them as `contract/openapi.yaml` says:

- **Helper link API** (`GET /api/helper/<token>`, `accept`, `decline`, `opt-out`, `checkin`, `confirm`). `/h/<token>` reads the card, sends `accept` with `qualified` and `available` true, offers decline and "don't ask me again", takes the PIN (403 wrong, 423 locked, 410 expired code) and confirms. A reload resumes from `card.status`.
- **Scout link for the Requester** (`POST /api/quests/{id}/scout-link`). The requester screen shows it with a copy button while the Scout is picked; the one-button run no longer needs an email key to be completed by a person.
- **Check-in and completion**: `POST /api/quests/{id}/checkin-code` (the screen shows the PIN and renews it every 60 seconds), `POST /api/quests/{id}/confirm`, and `quest_completed` once both confirmed.
- **Stand-in labels** (SID-99): `data.stand_in` on the four events, `actor_kind: STAND_IN`.
- **Structured names**: `scout_picked.data.scout.display_name` and `ranked`, `route_accepted.data.helper.display_name`, and `quest_checked_in.data.method`. The adapter reads them instead of parsing summaries; the receipt now names the real Helper.
- **Stand-ins and takeover, end to end in the browser** (SID-95..99). With `STAND_IN_MODE=demo`, short step timeouts and `manage.py run_timeouts`, a quest nobody answers is vouched and accepted by the AI stand-ins; the run screen shows the stand-in's own words with the "AI" mark. When the real Helper opens their link after the stand-in's yes, `/h/<token>` says so (`accepted_by_stand_in`) and offers "Yes, I'll help" or "Not this time"; a yes writes one `takeover` event and no second `quest_accepted`, and the quest carries on. The adapter holds a stand-in's accept frame for its `stand_in_reply` words and ignores `takeover` (the run screen never steps back).
- **QR check-in page**: `/c/<code>` opens from the Requester's QR (shown beside the PIN) and posts `POST /api/checkin/<code>` through the web server; one tap, then "You're checked in". 403, 410 and 409 read as invalid, expired and not now.
- Helper link and Scout link point at the web origin (`PUBLIC_BASE_URL`), and the OpenAPI entries for `events/stream` (signed `?token=`) and `NOT_SENT` are in.

Proof: `web/screenshots/django-*.png` come from browser runs (requester at 1280, Scout and Helper at 390), clicks only; `django-standin-*.png` and `django-qr-390.png` are the stand-in, takeover and QR runs. The Helper link for a quest nobody answered has no inbox to land in, so for that run it was minted in a Django shell (`mint_invite`); with email configured the stand-in's forward sends it.

## Still missing

1. ~~Stand-ins not shown end to end~~ Done on the web side (see above). Left over: a person's **decline** after a stand-in's yes (quest back to `SCOUTING`) and a real Scout replacing a stand-in's vouch both continue on the backend, but the run screen cannot step backwards, so it keeps showing the first answer until the quest moves on. Same screen-state gap as item 4.
2. ~~The Helper's name for the Requester before they accept~~ Done in the Stripe PR: `route_vouched.data.helper` also carries `display_name` and `vouch` when the Scout's `mention_allowed` is on (never email or phone). The web adapter can now say "Asking Runbo." Also in that PR: the demo seed uses the demo cast (Rayan, Rythm Panchal, Runbo Li at Magic Hour, and Nitya, Jack, Jay and Sammy by first name only; Priya Nair and the other invented people are gone).
3. ~~A page for the QR path~~ Done: the web serves `/c/<code>` (no change to the QR needed).
4. **After a Scout declines, a second `scout_picked` arrives.** The run screen cannot restart a step, so the adapter keeps the first Scout. Showing the second hop needs a new screen state; say if the demo should.
5. **No CORS middleware.** The web proxies through its own server so it does not need it; anything calling Django from another browser origin will fail.
6. **Stripe sandbox (SID-137, SID-141, in the Stripe PR for Jimmy's review).** A cash quest now puts a test-mode PaymentIntent on hold (`capture_method=manual`, confirmed server-side with `pm_card_visa`), captured on `COMPLETED`, cancelled on cancel/expire; the $16 Helper / $4 Scout Transfers follow with idempotency keys. Transfers need Stripe Connect enabled on the sandbox and a connected account on the recipient (`User.stripe_account_id`, new `Contact.stripe_account_id`); until then the ledger rows read `UNCLAIMED` with a note and a `reward_transferred` event says why. Still open: onboarding connected accounts (SID-139/140) and the web Payment Element (the create response carries `payment_client_secret` when the client must confirm).
