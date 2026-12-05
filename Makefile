# Same commands for everyone. Run `make help` for the list.
.DEFAULT_GOAL := help
.PHONY: help install backend web migrate test ios contract

help: ## List targets
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F ':.*## ' '{printf "  make %-10s %s\n", $$1, $$2}'

install: ## Install backend (uv) and web (npm) dependencies
	cd backend && uv sync
	cd web && npm ci

backend: ## Run the Django backend over ASGI on :8000
	cd backend && uv run uvicorn config.asgi:application --reload --port 8000

web: ## Run the Next.js dev server on :3000
	cd web && npm run dev

migrate: ## Apply Django migrations
	cd backend && uv run python manage.py migrate

test: ## Run backend tests
	cd backend && uv run python manage.py test

ios: ## Regenerate the Xcode project from ios/project.yml
	cd ios && xcodegen generate

contract: ## Regenerate contract/openapi.yaml (wired up in SID-35)
	@echo "Not wired up yet: SID-35 adds drf-spectacular and makes this write contract/openapi.yaml." && exit 1
