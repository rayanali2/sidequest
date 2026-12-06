"""Django settings for the OneAway backend.

Everything that differs between machines comes from environment variables.
Secrets never live in this file; the dev fallbacks below are safe placeholders.
"""

import os
import sys
from pathlib import Path

import dj_database_url
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = BASE_DIR.parent

# Local runs read the repo-root .env (see .env.example). Real env vars win;
# docker compose passes values in directly.
#
# Not under `manage.py test`: the unit tests must never reach Stripe, a model or a search provider, and a
# developer's .env holds real keys for those. Tests that need a key set their own with override_settings.
TESTING = len(sys.argv) > 1 and sys.argv[1] == "test"
if not TESTING:
    load_dotenv(REPO_ROOT / ".env", override=False)


def env_bool(name: str, default: bool = False) -> bool:
    return os.environ.get(name, str(default)).strip().lower() in {"1", "true", "yes", "on"}


def env_list(name: str, default: str = "") -> list[str]:
    return [item.strip() for item in os.environ.get(name, default).split(",") if item.strip()]


DEBUG = env_bool("DJANGO_DEBUG", default=True)

SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY", "")
if not SECRET_KEY:
    if not DEBUG:
        raise RuntimeError("DJANGO_SECRET_KEY must be set when DJANGO_DEBUG is off.")
    SECRET_KEY = "dev-only-not-a-secret"

ALLOWED_HOSTS = env_list("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1,0.0.0.0,backend")

# Base URL for links that open on real phones (Scout and Helper links):
# the laptop's LAN address or a tunnel, never assume localhost.
PUBLIC_BASE_URL = os.environ.get("PUBLIC_BASE_URL", "http://localhost:3000").rstrip("/")


INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "rest_framework",
    "drf_spectacular",
    "core",
    "accounts",
    "contacts",
    "quests",
    "rewards",
    "questmaster",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

# Served by uvicorn (ASGI) so Server-Sent Events can stream.
ASGI_APPLICATION = "config.asgi.application"
WSGI_APPLICATION = "config.wsgi.application"


# Postgres via DATABASE_URL (docker compose, SID-31). SQLite fallback for quick local runs.
DATABASES = {
    "default": dj_database_url.config(
        default=f"sqlite:///{BASE_DIR / 'db.sqlite3'}",
        conn_max_age=60,
    )
}
if DATABASES["default"]["ENGINE"].endswith("sqlite3"):
    # SQLite lets one writer in at a time. A transaction that reads first and writes later fails at once
    # with "database is locked" when another writer got in between (the live stream, a phone polling and
    # the payment worker all overlap). Taking the write lock at BEGIN makes writers wait their turn instead.
    DATABASES["default"].setdefault("OPTIONS", {}).update(transaction_mode="IMMEDIATE", timeout=20)

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"
USE_I18N = True
USE_TZ = True

STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
AUTH_USER_MODEL = "accounts.User"

# Signs Scout/Helper/viewer links. Falls back to SECRET_KEY in dev only.
LINK_SIGNING_SECRET = os.environ.get("LINK_SIGNING_SECRET") or SECRET_KEY

# QuestMaster LLM layer (SID-61): Pydantic AI on OpenRouter. Backend-only key.
OPENROUTER_API_KEY = os.environ.get("OPENROUTER_API_KEY", "")
OPENROUTER_FAST_MODEL = os.environ.get("OPENROUTER_FAST_MODEL", "anthropic/claude-haiku-5.5")
OPENROUTER_STRONG_MODEL = os.environ.get("OPENROUTER_STRONG_MODEL", "anthropic/claude-sonnet-5.5")
# Web search for the ranking agent / enrichment (SID-146). Set one; without a key web tools report "off".
EXA_API_KEY = os.environ.get("EXA_API_KEY", "")
BRAVE_SEARCH_API_KEY = os.environ.get("BRAVE_SEARCH_API_KEY", "")
# Ranking agent budget (SID-71): soft tool-call limit, hard caps, wall-clock seconds.
RANK_AGENT_TOOL_CALLS = int(os.environ.get("RANK_AGENT_TOOL_CALLS", "8"))
RANK_AGENT_TIMEOUT = float(os.environ.get("RANK_AGENT_TIMEOUT", "45"))
# Run background work (the one-button loop, Stripe calls) inline (tests) instead of in a thread.
QUEST_RUN_INLINE = env_bool("QUEST_RUN_INLINE", default=False)
# Replay recorded outputs from questmaster/fixtures/ instead of calling the network (offline dev / demo backup).
QUESTMASTER_FIXTURES = env_bool("QUESTMASTER_FIXTURES", default=False)

# Scout/Helper links expire with the quest, capped at this many hours (SID-73).
INVITE_TTL_HOURS = int(os.environ.get("INVITE_TTL_HOURS", "48"))
# Bounded expansion: try at most this many Scouts per quest before saying nobody fits (SID-75).
MAX_SCOUTS_PER_QUEST = int(os.environ.get("MAX_SCOUTS_PER_QUEST", "3"))
# Helpers a single Scout may try before the quest moves to the next Scout (decline/timeout/opt-out).
MAX_HELPERS_PER_SCOUT = int(os.environ.get("MAX_HELPERS_PER_SCOUT", "2"))
# Check-in (SID-88/89): how long one QR/PIN works before the Requester's screen fetches a new one,
# and how many wrong PINs before PIN entry locks until a fresh code is issued.
CHECKIN_CODE_TTL_SECONDS = int(os.environ.get("CHECKIN_CODE_TTL_SECONDS", "60"))
CHECKIN_PIN_ATTEMPTS = int(os.environ.get("CHECKIN_PIN_ATTEMPTS", "5"))
# Step timeouts (SID-95), seconds. Defaults suit real people; the demo sets 30 / 30 / 60 (see .env.example).
TIMEOUT_SCOUT_S = int(os.environ.get("TIMEOUT_SCOUT_S", "600"))
TIMEOUT_HELPER_S = int(os.environ.get("TIMEOUT_HELPER_S", "600"))
TIMEOUT_CHECKIN_S = int(os.environ.get("TIMEOUT_CHECKIN_S", "900"))
# After the check-in timeout both people are nudged; if nobody has checked in this long after the meetup
# time, the quest expires (no charge, no reward). Demo quests (AI stand-ins on) are only logged.
CHECKIN_EXPIRE_AFTER_S = int(os.environ.get("CHECKIN_EXPIRE_AFTER_S", "1800"))
TIMEOUT_TICK_S = float(os.environ.get("TIMEOUT_TICK_S", "1"))
# AI stand-ins (SID-98): off unless STAND_IN_MODE=demo (true/on/1 also accepted). A quest captures the
# setting when it's created; flipping it later doesn't change running quests.
STAND_IN_DEMO = os.environ.get("STAND_IN_MODE", "off").strip().lower() in {"demo", "true", "on", "1"}

# Messaging (SID-116/117). Without keys nothing is sent; the copy link is always the fallback.
RESEND_API_KEY = os.environ.get("RESEND_API_KEY", "")
RESEND_FROM = os.environ.get("RESEND_FROM", "")
TWILIO_ACCOUNT_SID = os.environ.get("TWILIO_ACCOUNT_SID", "")
TWILIO_AUTH_TOKEN = os.environ.get("TWILIO_AUTH_TOKEN", "")
# Or an API key (Console > API keys), which can be revoked without touching the account. When both halves
# are set they sign the request instead of the auth token; the account SID is still needed for the URL.
TWILIO_API_KEY_SID = os.environ.get("TWILIO_API_KEY_SID", "")
TWILIO_API_KEY_SECRET = os.environ.get("TWILIO_API_KEY_SECRET", "")
TWILIO_FROM = os.environ.get("TWILIO_FROM", "")
# A Twilio trial account only delivers to numbers verified in its console. List them here (E.164, comma
# separated) so everyone else goes straight to email instead of waiting on a text that never arrives.
# "*" = any number (a paid account).
TWILIO_VERIFIED_NUMBERS = set(env_list("TWILIO_VERIFIED_NUMBERS"))

# Stripe, TEST MODE ONLY (SID-136). No secret key: cash quests use the simulated ledger alone. With a
# test key, the Requester's card is held before dispatch and charged only on COMPLETED (rewards/payments.py).
STRIPE_SECRET_KEY = os.environ.get("STRIPE_SECRET_KEY", "").strip()
STRIPE_PUBLISHABLE_KEY = os.environ.get("STRIPE_PUBLISHABLE_KEY", "").strip()
STRIPE_WEBHOOK_SECRET = os.environ.get("STRIPE_WEBHOOK_SECRET", "").strip()
STRIPE_CONNECT_RETURN_URL = os.environ.get("STRIPE_CONNECT_RETURN_URL", f"{PUBLIC_BASE_URL}/stripe/return")
# Pinned on purpose: the API version the installed SDK (stripe==17.1.0, uv.lock) was built for.
STRIPE_API_VERSION = "2026-11-18.endive"
STRIPE_TIMEOUT_S = float(os.environ.get("STRIPE_TIMEOUT_S", "10"))
# Empty: api.stripe.com. Tests and stripe-mock (http://localhost:12111) point it elsewhere.
STRIPE_API_BASE = os.environ.get("STRIPE_API_BASE", "").strip()
# A failed capture/release/transfer is retried by the `timeouts` worker after this many seconds.
STRIPE_RETRY_S = int(os.environ.get("STRIPE_RETRY_S", "30"))
# Stage only: a Stripe test PaymentMethod (e.g. pm_card_bypassPending) the one button confirms with when
# the Requester's screen has no card form yet. Empty: the client confirms (PaymentSheet / Payment Element).
STRIPE_DEMO_CARD = os.environ.get("STRIPE_DEMO_CARD", "").strip()
# Stage only: pay a Scout or Helper who hasn't connected Stripe into a pre-verified test account made on
# the spot (Stripe's test identity data), so both Transfers show at once. Off: their share waits as
# UNCLAIMED until they connect (Scout: /api/me/payouts, Helper: the claim on their link).
STRIPE_DEMO_PAYOUTS = env_bool("STRIPE_DEMO_PAYOUTS", default=False)
# Stage only: false drops the "Stripe test mode" / "not real money" / "simulated" wording from every text,
# email, label and timeline line people read (`make stage-demo`, where everyone on screen is us). Keep it on
# whenever a real person gets a message: a share with no "test mode" next to it reads as real money.
TEST_MODE_LABELS = env_bool("TEST_MODE_LABELS", default=True)


def stripe_key_problem(secret: str, publishable: str) -> str | None:
    """Why these keys must not be used, or None. Never echoes a key."""
    if secret and not secret.startswith(("sk_test_", "rk_test_")):
        return "STRIPE_SECRET_KEY must be a Stripe test key (sk_test_...). Live keys are refused: no real money moves."
    if publishable and not publishable.startswith("pk_test_"):
        return "STRIPE_PUBLISHABLE_KEY must be a Stripe test key (pk_test_...)."
    return None


if problem := stripe_key_problem(STRIPE_SECRET_KEY, STRIPE_PUBLISHABLE_KEY):
    raise RuntimeError(problem)

# Server-Sent Events (SID-47): DB poll interval, heartbeat, and max stream lifetime (seconds).
SSE_POLL_SECONDS = float(os.environ.get("SSE_POLL_SECONDS", "0.5"))
SSE_HEARTBEAT_SECONDS = float(os.environ.get("SSE_HEARTBEAT_SECONDS", "15"))
SSE_MAX_SECONDS = float(os.environ.get("SSE_MAX_SECONDS", "1800"))
# After a quest ends, the stream (and polling's `done`) waits until no event has arrived for this long:
# the reward split, Stripe charge/Transfers and the outcome summary are written just after the last step.
SSE_END_GRACE_SECONDS = float(os.environ.get("SSE_END_GRACE_SECONDS", "8"))

# Contact identifiers are HMAC-hashed for the cross-Scout do-not-contact list.
CONTACT_HASH_SECRET = os.environ.get("CONTACT_HASH_SECRET") or SECRET_KEY
DEFAULT_PHONE_REGION = os.environ.get("DEFAULT_PHONE_REGION", "CA")

# Supabase Auth (SID-50). URL + anon key are public; the JWT secret is backend-only.
SUPABASE_URL = os.environ.get("SUPABASE_URL", "")
SUPABASE_JWT_SECRET = os.environ.get("SUPABASE_JWT_SECRET", "")
SUPABASE_JWKS_URL = os.environ.get("SUPABASE_JWKS_URL", "")
# DEBUG-only `X-Dev-User` header for seeded test personas, so the app runs before Supabase keys exist.
DEV_AUTH_ENABLED = env_bool("DEV_AUTH_ENABLED", default=True)
# A demo server (hackathon) can let the seeded test personas sign in with `X-Dev-User` without DEBUG, so the stage
# app needs no account. Only users with is_test=True; real accounts sign in with Supabase as always. Off by default.
PERSONA_SIGNIN = env_bool("PERSONA_SIGNIN", default=False)

REST_FRAMEWORK = {
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "accounts.auth.SupabaseJWTAuthentication",
        "accounts.auth.DevUserAuthentication",
        "rest_framework.authentication.SessionAuthentication",
    ],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
    "EXCEPTION_HANDLER": "core.errors.exception_handler",
}

# contract/openapi.yaml is generated from this (`make contract`); never hand-edit it.
SPECTACULAR_SETTINGS = {
    "TITLE": "OneAway API",
    "DESCRIPTION": "Requester → Scout → Helper. Every non-2xx response uses ErrorEnvelope.",
    "VERSION": "0.1.0",
    "SERVE_INCLUDE_SCHEMA": False,
    "COMPONENT_SPLIT_REQUEST": True,
    "SORT_OPERATIONS": True,
    # Stable enum names so generated clients don't rename them between runs.
    "ENUM_NAME_OVERRIDES": {
        "QuestStatusEnum": "quests.models.Quest.Status",
        "ModeEnum": "quests.models.Quest.Mode",
        "PaymentStatusEnum": "quests.models.Quest.PaymentStatus",
        "RewardTypeEnum": "quests.models.Quest.RewardType",
        "SourceEnum": "contacts.models.Contact.Source",
        "EventTypeEnum": "quests.event_types.EventType",
        "ActorKindEnum": "quests.models.Event.ActorKind",
    },
    "POSTPROCESSING_HOOKS": [
        "drf_spectacular.hooks.postprocess_schema_enums",
        "core.schema.add_error_envelope",
    ],
}
