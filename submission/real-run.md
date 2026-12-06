# The real run: Rayan asks, Adarsh vouches for Runbo, Runbo accepts, both get paid

**Decision: use Jimmy's Django stack, driven by our web UI with `ONEAWAY_BACKEND=django`. Do not extend the agent stack.**

- Django already does every step of the genuine two-hop with people, and it is browser-tested: the Scout link by text or email, `/s/<token>` with Adarsh's own contacts and his own pick, "Send it for me" to the Helper by text or email, the Helper's yes, the PIN and QR check-in, both confirmations, the Stripe hold, capture and Connect payouts, and a receipt that names who did what (#37, #38, #43, #45, #54, #60, #62, #65, #67; a live-model plus Stripe-sandbox rehearsal in #68).
- The agent stack has no Scout page and no contacts. Its human mode makes only the Helper's yes and the PIN real; the Scout's vouch is a model-written stand-in and the links are shown on screen. Making it real would mean rebuilding Django's Scout setup, consent, delivery and payouts in `agent/`, which the brief rules out.
- So the stage demo stays on the agent stack (simulated, unchanged, CI `agent-demo` green) and the real run is a different stack with a different set of keys. Nothing in `agent/`, `backend/`, `ios/` or `contract/` changed.
- What was missing was on our side only, and is now in: a way to rehearse the whole run with every text and email caught locally, a "Your name" field on the setup page (an emailed-code sign-in names someone after the start of their address, so Adarsh's text would have read "adarsh"), and a second way to reach a contact when adding them by hand (so Runbo's invite can fall back to email if the text is refused).

Legend: **🧑 needs a person** (a credential, a real phone or email, an account only they can open). Everything else is a command.

## 1. Rehearse first, with nothing delivered (no credentials, no people)

```sh
make install                  # once: backend (uv sync) and web (npm ci)
make real-rehearsal           # headless Chrome: Rayan on a laptop, Adarsh and Runbo on 390 px phones
```

It boots its own stack (a scratch database, Django, a local stand-in for Resend and Twilio, a local stand-in for Stripe, the web build), then does the run with real taps. **The Scout link and the Helper link are read out of the delivered text messages, never from Rayan's screen.** The stand-ins and the sink are `scripts/fake-delivery.py` and `scripts/fake-stripe.py`; it needs Chrome, `uv` and Python 3, and prints no phone number or address. Last run: 17 checks, about 20 s (see `test-evidence.md`).

To click through it yourself, `make real-stack` boots the same stack and keeps it up. It prints the web origin and an `/outbox` URL that shows every text and email "sent". Sign in as a test person on `/onboarding` and `/friends`. Stop it with Ctrl-C.

What the rehearsal does **not** prove: that a real phone receives a text, that Resend accepts your sender, Supabase sign-in, Stripe's own hosted onboarding form, a public URL, or iPhone Safari. Those are sections 2 to 5.

## 2. Credentials and where they go (local files only, never committed)

Two git-ignored files. Never paste a key into a chat, a PR or a screenshot.

| Goes in | What | Needs |
| --- | --- | --- |
| `.env` at the repo root (the backend reads it) | `SUPABASE_URL`, `SUPABASE_ANON_KEY` (public by design); `SUPABASE_JWT_SECRET` only if the project still signs with a shared secret, otherwise the backend reads the project's public keys itself | 🧑 a Supabase project |
| | `RESEND_API_KEY`, `RESEND_FROM` (a sender on a domain verified in Resend, or Resend's test sender, which delivers only to the account owner) | 🧑 Resend account |
| | `TWILIO_ACCOUNT_SID` plus `TWILIO_AUTH_TOKEN` (or `TWILIO_API_KEY_SID` and `TWILIO_API_KEY_SECRET`), `TWILIO_FROM`, and `TWILIO_VERIFIED_NUMBERS` = Adarsh's and Runbo's numbers in E.164, comma separated | 🧑 Twilio account, and on a trial account each of them has to confirm a code Twilio texts them |
| | `STRIPE_SECRET_KEY` (`sk_test_`), `STRIPE_PUBLISHABLE_KEY` (`pk_test_`); live keys are refused | 🧑 Stripe account in test mode with Connect on |
| | `OPENROUTER_API_KEY` and `QUESTMASTER_FIXTURES=false` for a live model; or leave the key empty and set `QUESTMASTER_FIXTURES=true` for recorded answers | optional |
| | `PUBLIC_BASE_URL` and `STRIPE_CONNECT_RETURN_URL` = the origin phones open (section 3) | 🧑 |
| | `STAND_IN_MODE=off`, `DEV_AUTH_ENABLED=false`, `TIMEOUT_SCOUT_S=1800`, `TIMEOUT_HELPER_S=1800`, `TIMEOUT_CHECKIN_S=1800` (real people need more than the 10 minute default) | none |
| `web/.env.local` (the web server reads it) | `ONEAWAY_BACKEND=django`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | the same Supabase and Stripe values |

In the Supabase dashboard (🧑): turn on the email code sign-in and, if you want Google, the Google provider; add `<web origin>/auth/callback` to the allowed redirect URLs; and put `{{ .Token }}` in the Magic Link email template so the mail carries the six-digit code.

`.env.example` has every name. `make check-secrets` fails the build if a backend-only key shows up in `web/`.

## 3. A URL the phones can open (🧑)

Adarsh's and Runbo's links open on their own phones, wherever they are. A laptop's LAN address only works on the same Wi-Fi. Only the **web** port (3000) has to be reachable: the web server calls Django on `127.0.0.1:8000` itself, so the backend is never exposed.

- Same room, same Wi-Fi: `PUBLIC_BASE_URL=http://<laptop LAN IP>:3000`.
- Different places: a tunnel or a host you control in front of port 3000 (for example Cloudflare Tunnel, ngrok, Tailscale Funnel). None is installed here and none was started. Use its `https://` origin for `PUBLIC_BASE_URL`, `STRIPE_CONNECT_RETURN_URL` and the Supabase redirect URL, then restart both servers.

## 4. Start it

```sh
make migrate                                   # once; do NOT run `make seed` (those are the test people)
make backend                                   # terminal 1: Django on :8000, reads .env
make timeouts                                  # terminal 2: step deadlines and Stripe retries
cd web && npm run build && npm run start -- --hostname 0.0.0.0     # terminal 3, after web/.env.local is in place
```

`make backend` reaches real services with the keys in `.env`. Before you add any, `make backend-offline` is the same server with every outside key blanked.

## 5. Get the people onboarded (each on their own phone, 🧑 all of it)

1. **Rayan** (laptop): open `<origin>/onboarding`, sign in, and under "3. Better matches" save **Your name** ("Rayan"). The texts say this name. On `<origin>/friends`, copy his invite link and send it to Adarsh.
2. **Adarsh** (phone): open Rayan's invite link, sign in, tap **Yes, we're friends**, then switch on **Let Rayan's quests come to me** and **Invites may say I referred them** (without the second, Runbo's text says "a friend of Rayan" and not his name). Then `<origin>/onboarding`:
   - **Your name**: "Adarsh". **Your mobile number**: the one in `TWILIO_VERIFIED_NUMBERS`, so his link comes by text.
   - **Contacts**: add **Runbo Li** (title CEO, company Magic Hour) with his mobile number and, in "A second way", his email. Or import a LinkedIn `Connections.csv` or a CSV with name, email and phone columns. Contacts stay his; Rayan never sees them.
   - **Connect Stripe** (test mode, a practice account) so him 20% is sent rather than waiting.
3. **Rayan** (laptop): `<origin>/friends`, under "Waiting for you", tap **Confirm** next to Adarsh. His row must read "Your quests can go to Adarsh".
4. **Runbo**: nothing to do ahead. No app, no sign-in. He only needs his phone on and, on a Twilio trial, to have confirmed Twilio's code.

## 6. The run, and what each person sees and taps

| Who | Sees | Taps |
| --- | --- | --- |
| **Rayan**, laptop `<origin>/` | The ask box, then "Live run". With Stripe on, a panel: $20.00 CAD, $16.00 and $4.00, test mode | Types the ask (with a live model something Runbo fits, for example "A 5-minute intro chat with a founder or CEO"). **Start**, then **Hold with a test card** |
| **Adarsh**, phone | A text: "Rayan needs a quick favor: … Pick someone and vouch: link". The page lists people from his own contacts, Runbo first | Opens the link, taps **Runbo Li**, types one line of his own, **Vouch**, then **Send it for me** |
| **Runbo**, phone | A text: "Adarsh (a friend of Rayan) referred you for Rayan's request … Details, accept or opt out: link". The page shows the ask, his words, when and where, and his $16.00 share marked test money | **Yes, I'll help** |
| **Rayan** | The six-digit PIN and a QR code | Reads the PIN to Runbo or shows the QR |
| **Runbo** | A PIN box | Types the PIN, **Check in**, then **It happened** |
| **Rayan** | **It happened** appears after check-in | **It happened**; the receipt link appears |
| **Runbo** | "Thank you." and his share, "unclaimed" for a moment | **Claim your reward**; Stripe's hosted test onboarding opens and a person fills it with Stripe's test data (🧑), then **Back to your reward** |
| **Rayan** | The receipt: the route Rayan → Adarsh → Runbo, Adarsh's own vouch, the check-in, both confirmations, $16.00 and $4.00 each marked test money, and the Stripe test transfers | |

No step is an AI stand-in with `STAND_IN_MODE=off`, and the receipt shows no AI mark. Everything is Stripe test mode: say "test money" aloud, never "real money".

If a text does not arrive, nothing is lost: Rayan's screen shows the Scout link with a copy button, and Adarsh's page after **Vouch** offers **Copy the link** and **Share the link** for Runbo.

## 7. After

Adarsh can **Delete my contacts** on `/onboarding` (two taps). Remove him and Runbo's numbers from `TWILIO_VERIFIED_NUMBERS` and clear the keys from `.env` when you are done. If a key was ever pasted anywhere shared, rotate it.

## Also needs a person, in short

- Supabase project and dashboard settings; Resend, Twilio and Stripe test accounts and keys.
- Adarsh's and Runbo's real mobile numbers (and Runbo's email), only ever typed into their own onboarding or your local `.env`.
- Twilio trial verification of both numbers.
- A public origin for phones that are not on your Wi-Fi.
- Adarsh's own onboarding on his phone (section 5, step 2) and Rayan's confirmation.
- Filling Stripe's hosted test onboarding for Runbo's claim (and Adarsh's connect).
- A first look on a real iPhone: the browser runs here are Chrome emulation.
