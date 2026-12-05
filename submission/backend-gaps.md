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

## Shares for a stand-in's step (#50), as the web shows them

When an AI stand-in answered for the Scout or the Helper, that person's share is written `WITHHELD`: not given, not charged, a partial capture. Verified on the Django stack in simulated mode (`STAND_IN_MODE=demo`, 2026-12-05, `be820b5`) with a stand-in Scout and a Helper who confirmed. The receipt (`GET /api/quests/{id}/receipt`, and `/receipt?quest=<id>` on the web) shows the Helper's $16.00 as `ALLOCATED` with a "test money" mark, the Scout's $4.00 as `WITHHELD` labelled "not given, an AI stand-in answered" with an AI mark, and the message "The Scout's $4.00 CAD isn't given or charged: an AI stand-in answered for them." The web needed no change. Stripe-backed capture was not run (no test key available to this task).

## Still missing

1. ~~Stand-ins not shown end to end~~ Done on the web side (see above). Left over: a person's **decline** after a stand-in's yes (quest back to `SCOUTING`) and a real Scout replacing a stand-in's vouch both continue on the backend, but the run screen cannot step backwards, so it keeps showing the first answer until the quest moves on. Same screen-state gap as item 4.
2. ~~**The Helper's name for the Requester before they accept.**~~ Done by #50 (Helper named at vouch). Original note: `route_vouched.data.helper` carries only `title` (and `company` when known), so the screens say "Helper" until the receipt. If the Scout's `mention_allowed` is on, also send `display_name` and the vouch line there, so "Asking Runbo." can name them. Never email or phone.
3. ~~A page for the QR path~~ Done: the web serves `/c/<code>` (no change to the QR needed).
4. ~~**After a Scout declines, a second `scout_picked` arrives.**~~ Mostly done on the web: the adapter now sends a `reroute` step, the requester's link panel shows the next Scout's link and later steps name that Scout. Left over: the Scout face already drawn on the run screen does not change. Original note: The run screen cannot restart a step, so the adapter keeps the first Scout. Showing the second hop needs a new screen state; say if the demo should.
5. **No CORS middleware.** The web proxies through its own server so it does not need it; anything calling Django from another browser origin will fail.

## For the genuine run (submission/real-run.md)

The real run on Django needed nothing from `backend/` to work, and none of it was changed. Requests that would make it simpler or safer, for Jimmy's agents:

1. **Provider base URLs as settings.** `core/messaging.py` posts to `https://api.resend.com/emails` and `https://api.twilio.com/...` as fixed strings, so a rehearsal cannot catch the texts and emails without patching `httpx`. Today `scripts/fake-delivery-shim/sitecustomize.py` does that from outside, only when `FAKE_DELIVERY_BASE` is set. A `RESEND_API_BASE` and `TWILIO_API_BASE` setting (empty means the real host, like `STRIPE_API_BASE`) would let the shim go and `scripts/fake-delivery.py` be used the way `scripts/fake-stripe.py` is.
2. **A sign-in's name.** An emailed-code Supabase sign-in names the user after the start of the address (`accounts/auth.py`, `user_from_claims`), and every text and email says that name. The web now has a "Your name" field on `/onboarding` that PATCHes `display_name`, so nothing is blocked, but a first-time user who never visits that page is texted as "rayan". If the backend could mark a user whose name came from an address ("name not set"), the web could ask for it before the first quest.
3. **A refused text with no email on file.** For a Helper added by hand with only a phone number, a refused SMS (an unverified number on a trial account) ends in `NOT_SENT` and the Scout copies the link. The web now lets a contact be added with both a phone and an email, so the invite can fall back, but the Scout's own "Not in my contacts" form on `/s/<token>` still takes one way to reach them.
