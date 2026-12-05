# What the web needs from `backend/` (for Jimmy's agents)

Written while wiring `web/` to Django (SID-110, SID-111; `ONEAWAY_BACKEND=django`, see `web/README.md`).
Everything below was checked over HTTP against `main` at `383f33b` with `make migrate seed` and `QUESTMASTER_FIXTURES=true`.
None of it was changed from the web side: `backend/`, `contract/` and `ios/` are untouched.

What works today, end to end through the web: create a quest, the one button, `scout_picked`, a Scout's vouch and forward, `route_vouched`, `invite_sent`, and the live SSE timeline. The stage and the requester screen both render from it.

## Blocking the stage demo

1. **No HTTP way to accept, check in or complete.** The Helper link is `PUBLIC_BASE_URL/h/<token>`, but there is no `/api/helper/<token>` route (a probe returns 404) and no check-in or completion endpoint. So `quest_accepted`, `route_accepted`, `quest_checked_in` and `quest_completed` are never written by a request, and no quest gets past `VOUCHED`. `web/` already has the Helper page at `/h/<token>` (SID-110) and calls these paths through its own server, so Jimmy's side only has to match them:

   | Call | Request | Response the page reads |
   |---|---|---|
   | `GET /api/helper/<token>` | none, public (the signed token is the credential) | `{status, ask, location, scout: {display_name}, requester: {display_name}, reward: {currency, share_cents}}`. Every field optional; no email or phone. `404` or `405` shows "Accepting opens soon". `410` shows "Already taken or expired" |
   | `POST /api/helper/<token>/accept` | no body | `2xx` writes `quest_accepted` and `route_accepted`. `409` or `410` closes the page |
   | `POST /api/helper/<token>/checkin` | `{"pin": "123456"}` | `2xx` writes `quest_checked_in` (with `data.method`, item 6). `401` or `403` is "That PIN is wrong" |

   The pages render and the Scout side works today (`/s/<token>`, on the existing Scout link API, proven in `web/screenshots/django-scout-390.png`); `web/screenshots/django-helper-390.png` shows the Helper page with the accept still pending. The web adapter already maps those four events and the quest's `split` to the accept, check-in and split steps, so it needs nothing more once they exist. Proof of that: the screenshots `web/screenshots/django-complete-1280.png` and `django-receipt-1280.png` come from a run where the missing steps were played by calling the backend's own `quests.scout.vouch`, `quests.scout.forward` and `quests.state.transition` from a shell. Nothing was added to the repo for that.
2. **The one-button run never hands out the Scout link.** `POST /api/quests/{id}/run` emails the link (Resend is off without keys) and stores only its HMAC, so the raw `/s/<token>` is unrecoverable. Only the manual pick (`POST /api/quests/{id}/scout`) returns `scout_link`. Without an email key, nobody can act as the Scout for a one-button run. Either return `scout_link` in the run response for the requester (or expose it to an authenticated `GET`), or ship the stand-in runner.
3. **No stand-in runner.** `.env.example` lists `STAND_IN_MODE`, and `Route.actor`, `ActorKind.STAND_IN` and the `stand_in` flag on the Scout card exist, but nothing reads the setting or acts when a Scout or Helper times out. The agent service's simulated demo works this way, and the stage runbook relies on it so the run always completes.

## Needed for the screens to name people

4. **Structured Scout and Helper on events.** `scout_picked` carries `data: {position, suggested}` and the name only in `summary` ("Rythm Panchal picked as Scout."), which the adapter parses with a regex. `route_vouched` names nobody, so the Helper shows as "Helper". Please add:
   - `scout_picked.data.scout = {id, display_name, photo_url}` and, if cheap, the top few ranked Scouts with a one-line `reason` (the reveal shows the runner-up too).
   - `route_vouched.data.helper = {display_name, title, company}`, gated by the Scout's `mention_allowed`, with the one-line vouch text. Never the email or phone.
5. **Stand-in flag on events.** `invite_sent` and `quest_accepted` should say whether a person or a stand-in acted (`actor_kind` is on the event, but the adapter cannot tell from the web side whether to show the "AI stand-in" badge without it; today it treats every run as a person).
6. **Check-in method.** `quest_checked_in` does not say PIN or QR, so the screen shows "PIN". Add `data.method`.

## Smaller

7. `GET /api/quests/{id}/events/stream` is a plain Django view, so it ignores `Authorization` and `X-Dev-User` and answers 403 without the signed `?token=` from `QuestSerializer.viewer_token`. The web uses the token, so this is fine, but the OpenAPI entry should say so.
8. There is no CORS middleware. The web does not need it (it proxies through its own server), but anything calling Django from a browser origin will fail.
9. After a Scout declines, a second `scout_picked` arrives. The run screen cannot restart a step, so the adapter shows the first Scout and ignores the second. If the demo needs to show the second hop, we need a new screen state for it.
10. `PUBLIC_BASE_URL` points the Scout and Helper links at the web origin (`/s/<token>`, `/h/<token>`). Done on our side (SID-110): `web/` now serves both. `/s/<token>` is live on the Scout link API; `/h/<token>` waits on item 1.
11. `POST /api/scout/<token>/forward` with `SEND_FOR_ME` answers `200 {"status":"NOT_SENT"}` when no email or SMS key is set. The Scout page handles it (it offers Copy and Share), but the OpenAPI response should list `NOT_SENT` next to `FORWARDED`.
