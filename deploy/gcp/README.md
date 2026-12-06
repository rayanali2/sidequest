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

## Refresh the demo seed

After deploying, Jimmy can refresh the labeled demo users and contacts on the VM without deleting quests:

```sh
sudo systemd-run --wait --pipe --collect \
  -p User=oneaway -p Group=oneaway \
  -p WorkingDirectory=/opt/oneaway/app/backend \
  -p EnvironmentFile=/etc/oneaway/backend.env \
  -p EnvironmentFile=/etc/oneaway/secret.env \
  -p EnvironmentFile=-/etc/oneaway/stripe.env \
  -p EnvironmentFile=-/etc/oneaway/demo.env \
  /opt/oneaway/app/backend/.venv/bin/python manage.py seed_demo
```

The command updates only the labeled demo personas and contacts. `seed_demo --reset` deletes all test users and their data, including quests; use it only when a clean slate is intended. Photos already in `web/public/people/` are matched by name in the web field. Rayan, Adarsh, and Jimmy get `photo_url` pointing at `rayan.jpg`, `adarsh.jpg`, and `jimmy.jpg` on the web origin. Run `seed_demo` again after a deploy that adds a portrait, so an existing demo user picks up the new URL.

## Keys and settings

`push.sh` builds the server's env files from `.env`, taking only the service keys and tunables (OpenRouter, Exa, Brave, Resend, Supabase, Stripe test keys, timeouts). It refuses a Stripe key that isn't `sk_test_`. Everything that describes a laptop is set for the server instead:

- `DJANGO_DEBUG=false` and `DEV_AUTH_ENABLED=false`: test-persona sign-in (`X-Dev-User`) is off. People sign in with Supabase email + password.
- `QUESTMASTER_FIXTURES=false`: the real model ranks when `OPENROUTER_API_KEY` is set.
- `PUBLIC_BASE_URL` and `ONEAWAY_PUBLIC_ORIGIN` are the web's HTTPS address, so emailed links and the check-in QR open on any phone.
- `DJANGO_SECRET_KEY` is made once on the VM (`/etc/oneaway/secret.env`) and never leaves it, so signed links survive redeploys.

Twilio keys are never copied: the server sends no texts. Scout and Helper links go out by email (Resend), and the Requester can always copy or share the link.

The env files are root-owned and readable only by the `oneaway` service user (`/etc/oneaway/*.env`, mode 640).

## Demo wording

`make deploy-labels LABELS=off` hides "Stripe test mode" / "test money" on the server (pages, emails, the server's text in the app), as on the stage; build the iOS app with `TEST_MODE_LABELS=off` to match. `LABELS=on` brings it back. Keep it on whenever people outside the team use the server. The setting lives in `/etc/oneaway/demo.env` and survives `make deploy`.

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
