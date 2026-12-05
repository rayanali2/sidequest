"""Point the backend's two outbound providers at scripts/fake-delivery.py. Development only.

Python imports `sitecustomize` at start-up when this folder is on PYTHONPATH. With FAKE_DELIVERY_BASE
unset it does nothing at all. With it set, an `httpx.post` to Resend or Twilio goes to that base
instead; everything else (Stripe, the model, search) is left alone.
"""

import os

_BASE = os.environ.get("FAKE_DELIVERY_BASE", "").strip().rstrip("/")

if _BASE:
    import httpx

    _post = httpx.post
    _RESEND = "https://api.resend.com"
    _TWILIO = "https://api.twilio.com"

    def post(url, *args, **kwargs):
        text = str(url)
        if text.startswith(_RESEND):
            url = _BASE + text[len(_RESEND):]
        elif text.startswith(_TWILIO):
            url = _BASE + text[len(_TWILIO):]
        return _post(url, *args, **kwargs)

    httpx.post = post
