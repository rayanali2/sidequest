# Contract

`openapi.yaml` here is **generated** from the Django REST Framework code with drf-spectacular. Do not edit it by hand.

- Regenerate after any API change: `make contract`, then commit the file.
- CI fails if the committed file is out of date with the code.
- Live docs while the backend runs: http://localhost:8000/api/docs (raw schema at `/api/schema`).
- Every non-2xx response uses the `ErrorEnvelope` schema: `{"error": {"code", "message", "fields"}}`. Codes are listed in `ErrorCode` (source: `backend/core/errors.py`).
- The web client (SID-37) and the Swift client (SID-38) are generated from / checked against this file.
