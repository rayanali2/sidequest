# Same commands for everyone. Run `make help` for the list.
.DEFAULT_GOAL := help
.PHONY: help install backend backend-offline timeouts enrich eval web migrate test ios ios-test ios-ui ios-ui-card ios-ui-signin ios-ui-stage ios-run contract up down reset logs compose-smoke fake-stripe fake-delivery real-stack real-rehearsal stage-demo stage-demo-ios fake-supabase check-secrets lint fmt seed reseed smoke deploy-create deploy deploy-webhook deploy-labels judge-demo judge-demo-deployed judge-demo-reset demo-deployed deploy-personas

help: ## List targets
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F ':.*## ' '{printf "  make %-14s %s\n", $$1, $$2}'

up: ## Start db + backend + web in Docker (http://localhost:3000, :8000)
	docker compose up --build

down: ## Stop the Docker stack (keeps the database)
	docker compose down

reset: ## Wipe the database and start fresh (between rehearsals)
	docker compose down -v && docker compose up --build

logs: ## Follow logs from the Docker stack
	docker compose logs -f

compose-smoke: ## Clean-start check: fresh copy + .env.example + docker compose up, on its own ports, then removed
	./scripts/compose-smoke.sh

smoke: ## Headless human-mode run on the agent stack: requester, Helper and Scout contexts, real clicks (needs Chrome; builds web once)
	cd web && npm run smoke

check-secrets: ## Fail if backend-only keys leak into web/ or ios/
	./scripts/check-secrets.sh

install: ## Install backend (uv) and web (npm) dependencies
	cd backend && uv sync
	cd web && npm ci

backend: ## Run the Django backend over ASGI on :8000
	cd backend && uv run uvicorn config.asgi:application --reload --port 8000

# Every outside-service key from .env set empty: nothing reaches Stripe, email, SMS, search or a model.
# No recorded answers either: each AI step uses its rule or template, so the text matches the quest that was typed.
OFFLINE = STRIPE_SECRET_KEY= STRIPE_PUBLISHABLE_KEY= STRIPE_WEBHOOK_SECRET= OPENROUTER_API_KEY= EXA_API_KEY= \
	BRAVE_SEARCH_API_KEY= RESEND_API_KEY= TWILIO_ACCOUNT_SID= TWILIO_AUTH_TOKEN= TWILIO_API_KEY_SID= \
	TWILIO_API_KEY_SECRET= QUESTMASTER_FIXTURES=false

backend-offline: ## The backend with every outside-service key blanked, for browser tests and demos that must not send or charge anything
	cd backend && $(OFFLINE) uv run uvicorn config.asgi:application --port 8000

web: ## Run the Next.js dev server on :3000
	cd web && npm run dev

timeouts: ## Fire Scout/Helper/check-in timeouts every second (run next to `make backend`)
	cd backend && uv run python manage.py run_timeouts

stripe-check: ## One cash quest against the Stripe sandbox: one charge, two Transfers that add up (WEBHOOKS=30 also checks webhooks)
	cd backend && uv run python manage.py stripe_check --webhooks $(or $(WEBHOOKS),0)

demo-deployed: ## One command: the deployed server with demo_rayan in the app (simulator) and real email to STAGE_*_EMAIL; rerun between runs (SIM="iPhone 17e")
	scripts/demo-deployed.sh

deploy-personas: ## PERSONAS=on lets the seeded test personas sign in on the server and seeds them fresh; PERSONAS=off switches it off
	deploy/gcp/personas.sh $(PERSONAS)

deploy-create: ## Make the GCP VM (e2-micro, static IP, HTTPS firewall) in PROJECT (default stan-516601)
	deploy/gcp/create.sh

deploy: ## Ship the committed code (REF, default HEAD) to the GCP VM, keys from .env (ENV_FILE)
	deploy/gcp/push.sh

deploy-webhook: ## Point the Stripe sandbox's webhooks at the deployed API and give the VM the signing secret
	deploy/gcp/stripe-webhook.sh

deploy-labels: ## LABELS=off drops the server's test-mode wording for a demo; LABELS=on brings it back (survives redeploys)
	deploy/gcp/labels.sh $(LABELS)

stripe-listen: ## Forward the Stripe sandbox's webhooks to localhost:8000 (Stripe CLI; uses STRIPE_SECRET_KEY from .env, no login)
	@set -a; . ./.env; set +a; stripe listen --api-key "$$STRIPE_SECRET_KEY" --forward-to localhost:8000/webhooks/stripe

fake-stripe: ## A local stand-in for Stripe's API on :12111, to run the hold, claim and Transfers with no Stripe account
	python3 scripts/fake-stripe.py 12111

fake-delivery: ## A local stand-in for Resend and Twilio on :12112: texts and emails land in a sink you can read at /outbox (see scripts/fake-delivery.py for the backend env that points at it)
	python3 scripts/fake-delivery.py 12112

real-stack: ## The whole local stack for the genuine run, nothing delivered: Django + test people, fake Resend/Twilio/Stripe, the web build. Prints the origin; Ctrl-C stops it
	node scripts/real-run-stack.mjs

real-rehearsal: ## Rehearse the genuine two-hop run end to end in headless Chrome (laptop + two 390 px phones), every message to the local sink
	cd web && npm run e2e:real

stage-demo: ## The stage demo as three phones: Rayan in the iOS app, Adarsh and Runbo on their pages, all on this Mac, no test-money wording, live AI ranking (STAGE_AI=rules for none). See DEMO.md
	node scripts/stage-demo.mjs

stage-demo-ios: ## Two simulators and a real Helper phone; STAGE_MODE=live uses the deployed server and normal sign-in. See submission/demo-runbook.md
	node scripts/stage-demo.mjs --ios $(if $(filter live,$(STAGE_MODE)),--live)

judge-demo: ## Rayan in the app (demo_rayan, this Mac); the judge holds one real phone as Scout, then Helper, via a QR on a cloudflared tunnel
	node scripts/stage-demo.mjs --judge

judge-demo-deployed: ## The same on the deployed server, with your real account in the app (run judge-demo-reset first; SIM="iPhone 17e")
	node scripts/judge-demo.mjs

judge-demo-reset: ## Set up / reset the judge demo on the deployed server: REQUESTER=<your email in the app> (it must have signed in once)
	deploy/gcp/judge-reset.sh "$(REQUESTER)"

fake-supabase: ## A local stand-in for Supabase Auth on :54321 (email code 123456, a Google redirect), to run sign-in with no project
	python3 scripts/fake-supabase.py 54321

eval: ## Score ranking on the labeled eval set (MODE=fallback|scripted|live|guardrails; live needs OPENROUTER_API_KEY)
	cd backend && uv run python manage.py eval_ranking --mode $(or $(MODE),fallback)

enrich: ## Look up public work info for consenting Scouts' contacts now (needs EXA/BRAVE + OpenRouter keys)
	cd backend && uv run python manage.py enrich_contacts --limit 300

migrate: ## Apply Django migrations
	cd backend && uv run python manage.py migrate

seed: ## Seed labeled demo personas (idempotent); add to Docker with SEED_DEMO=true
	cd backend && uv run python manage.py seed_demo

reseed: ## Delete all test personas and seed again
	cd backend && uv run python manage.py seed_demo --reset

test: ## Run backend tests
	cd backend && uv run python manage.py test

ios: ## Regenerate the Xcode project from ios/project.yml
	cd ios && xcodegen generate

ios-test: ## Test the iOS API client (models, client, live events) on this Mac
	cd ios/OneAwayKit && swift test

ios-ui: ## Tap through the iOS app in a simulator (needs `make migrate seed` then `make backend-offline` running; SIM="iPhone 17e", SHOTS=folder for screenshots, API=http://localhost:8010 for a second, key-free backend)
	cd ios && TEST_RUNNER_SCREENSHOT_DIR="$(SHOTS)" $(if $(API),TEST_RUNNER_API_BASE_URL="$(API)") xcodebuild test -project OneAway.xcodeproj -scheme OneAway -destination 'platform=iOS Simulator,name=$(or $(SIM),iPhone 17e)' CODE_SIGNING_ALLOWED=NO $(if $(API),API_BASE_URL="$(API)") | grep -E "Test Case|error:|TEST (SUCCEEDED|FAILED)|skipped"

ios-ui-card: ## Type Stripe's test card into the app's card form (PaymentSheet), against the Stripe sandbox; needs a backend with STRIPE_SECRET_KEY and STRIPE_PUBLISHABLE_KEY and no STRIPE_DEMO_CARD on :8000
	cd ios && xcodebuild test -project OneAway.xcodeproj -scheme OneAway -destination 'platform=iOS Simulator,name=$(or $(SIM),iPhone 17e)' -only-testing:OneAwayUITests/CardSheetTests CODE_SIGNING_ALLOWED=NO | grep -E "Test Case|error:|TEST (SUCCEEDED|FAILED)|skipped"

ios-ui-signin: ## Tap through email + password sign-in in a simulator, against the fake Supabase and a throwaway key-free backend it starts itself (SIM="iPhone 17e")
	scripts/ios-ui-signin.sh "$(or $(SIM),iPhone 17e)"

ios-ui-stage: ## Tap the stage demo's app (labels off) in a simulator against a stage stack it starts itself (SIM="iPhone 17")
	node scripts/ios-ui-stage.mjs "$(or $(SIM),iPhone 17)"

ios-run: ## Open the iOS app in a simulator, signed in as Rayan, against a local backend (API=the URL `make real-stack` prints; SIM="iPhone 17e"). See DEMO.md
	scripts/ios-run.sh "$(or $(API),http://localhost:8000)" "$(or $(SIM),iPhone 17e)"

contract: ## Regenerate contract/openapi.yaml from the DRF code (commit the result)
	cd backend && uv run python manage.py spectacular --file ../contract/openapi.yaml --validate --fail-on-warn

lint: ## Lint + format-check the backend (ruff)
	cd backend && uv run ruff check . && uv run ruff format --check .

fmt: ## Auto-fix lint and formatting in the backend
	cd backend && uv run ruff check --fix . && uv run ruff format .
