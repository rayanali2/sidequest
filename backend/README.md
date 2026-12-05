# OneAway backend

Django + Django REST Framework, served over ASGI by uvicorn so Server-Sent Events can stream.

```sh
uv sync
uv run python manage.py migrate
uv run uvicorn config.asgi:application --reload --port 8000
curl localhost:8000/api/health   # {"status":"ok"}
uv run python manage.py test
```

Settings come from environment variables (`DJANGO_DEBUG`, `DJANGO_SECRET_KEY`, `DJANGO_ALLOWED_HOSTS`, `DATABASE_URL`).
Without `DATABASE_URL` it falls back to a local SQLite file; docker compose points it at Postgres.

- `config/`: project settings, URLs, ASGI entry point.
- `core/`: shared pieces (health check for now).
