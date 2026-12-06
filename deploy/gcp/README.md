# OneAway on one GCP VM

The cheapest setup that works for real phones: one `e2-micro` VM (inside Google's free tier in `us-central1`), no Docker.

| Piece | How it runs |
| --- | --- |
| HTTPS | Caddy, Let's Encrypt certificates for free `sslip.io` names (no domain to buy) |
| Web | `https://<ip-with-dashes>.sslip.io`: Next.js (`next start`) as the `oneaway-web` service |
| API | `https://api.<ip-with-dashes>.sslip.io`: Django on uvicorn as the `oneaway-backend` service, for the iOS app and Stripe webhooks |
| Database | SQLite at `/var/lib/oneaway/db.sqlite3` |

Live today: <https://34-122-232-9.sslip.io> and <https://api.34-122-232-9.sslip.io> (project `stan-516601`, VM `oneaway`, zone `us-central1-a`).

## Commands (from the repo root)

```
make deploy-create    # once: VM, static IP, firewall for 80/443
make deploy           # every release: builds the web here, ships the committed code, migrates, restarts
make deploy-webhook   # once (or after the IP changes): Stripe sandbox webhooks to the API
```

`PROJECT`, `ZONE`, `VM`, `REF` and `ENV_FILE` override the defaults. `make deploy` ships committed code only (`git archive`), never your working tree.

## Keys and settings

`push.sh` builds the server's env files from `.env`, taking only the service keys and tunables (OpenRouter, Exa, Brave, Resend, Twilio, Supabase, Stripe test keys, timeouts). It refuses a Stripe key that isn't `sk_test_`. Everything that describes a laptop is set for the server instead:

- `DJANGO_DEBUG=false` and `DEV_AUTH_ENABLED=false`: test-persona sign-in (`X-Dev-User`) is off. People sign in with Supabase email + password.
- `QUESTMASTER_FIXTURES=false`: the real model ranks when `OPENROUTER_API_KEY` is set.
- `PUBLIC_BASE_URL` and `ONEAWAY_PUBLIC_ORIGIN` are the web's HTTPS address, so emailed links and the check-in QR open on any phone.
- `DJANGO_SECRET_KEY` is made once on the VM (`/etc/oneaway/secret.env`) and never leaves it, so signed links survive redeploys.

The env files are root-owned and readable only by the `oneaway` service user (`/etc/oneaway/*.env`, mode 640).

## Texts (Twilio)

The server texts the Scout and Helper links when `.env` has a Twilio number. Once the Twilio account has a balance:

```
make twilio-check                 # balance, numbers the account owns, whether TWILIO_FROM is one of them
make twilio-check BUY=437         # buy one Toronto SMS number (skipped if the account already owns one)
```

Then set `TWILIO_FROM=<that number>` and `TWILIO_VERIFIED_NUMBERS=*` (a paid account can text anyone; on a trial, list the verified numbers instead) in `.env`, run `make twilio-check TO=<your phone>` to get one test text, and `make deploy`. A Canadian number texting Canadian phones needs no US A2P 10DLC registration.

## iOS against the server

Put the API in `ios/Config/Local.xcconfig` (git-ignored), then `make ios`:

```
API_BASE_URL = https:/$()/api.34-122-232-9.sslip.io
```

## Looking around

```
gcloud compute ssh oneaway --zone us-central1-a --project stan-516601
sudo journalctl -u oneaway-backend -f      # or oneaway-web, caddy
sudo sqlite3 /var/lib/oneaway/db.sqlite3
```

## Cost

The e2-micro and its 30 GB standard disk fall under the free tier in `us-central1`. The static external IP and network egress are billed (a few dollars a month at most for a demo). `gcloud compute instances delete oneaway` and `gcloud compute addresses delete oneaway-ip --region us-central1` remove everything.
