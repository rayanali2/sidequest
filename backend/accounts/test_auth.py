import time
from unittest import mock

import jwt
from cryptography.hazmat.primitives.asymmetric import ec
from django.test import TestCase, override_settings

from accounts.auth import _jwks_client
from accounts.models import User

SECRET = "test-supabase-jwt-secret-at-least-32-bytes-long"


def make_token(sub="7f1c-sub", exp_in=3600, key=SECRET, alg="HS256", aud="authenticated", **extra) -> str:
    claims = {"sub": sub, "aud": aud, "exp": int(time.time()) + exp_in, "email": "rayan@example.com"}
    claims |= {"user_metadata": {"full_name": "Rayan A", "avatar_url": "https://example.com/r.png"}} | extra
    return jwt.encode(claims, key, algorithm=alg)


@override_settings(SUPABASE_JWT_SECRET=SECRET, SUPABASE_URL="", SUPABASE_JWKS_URL="")
class SupabaseJWTTests(TestCase):
    def get_me(self, token: str):
        return self.client.get("/api/me", headers={"Authorization": f"Bearer {token}"})

    def test_first_sign_in_creates_user_then_reuses_it(self) -> None:
        response = self.get_me(make_token())
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["display_name"], "Rayan A")
        self.get_me(make_token())
        self.assertEqual(User.objects.filter(supabase_sub="7f1c-sub").count(), 1)

    def test_expired_token_is_401_unauthenticated(self) -> None:
        response = self.get_me(make_token(exp_in=-120))
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.json()["error"]["code"], "UNAUTHENTICATED")
        self.assertIn("expired", response.json()["error"]["message"])
        self.assertEqual(response["WWW-Authenticate"], 'Bearer realm="api"')

    def test_bad_signature_wrong_audience_and_garbage_rejected(self) -> None:
        for token in (make_token(key="x" * 40), make_token(aud="anon"), "not-a-jwt"):
            self.assertEqual(self.get_me(token).status_code, 401, token)

    def test_no_token_is_401(self) -> None:
        self.assertEqual(self.client.get("/api/me").status_code, 401)

    @override_settings(SUPABASE_JWT_SECRET="")
    def test_unconfigured_server_rejects_bearer(self) -> None:
        self.assertEqual(self.get_me(make_token()).status_code, 401)


@override_settings(SUPABASE_JWT_SECRET="", SUPABASE_URL="https://proj.supabase.co", SUPABASE_JWKS_URL="")
class SupabaseJWKSTests(TestCase):
    def test_es256_token_verified_via_jwks(self) -> None:
        private_key = ec.generate_private_key(ec.SECP256R1())
        token = make_token(key=private_key, alg="ES256", sub="es-sub")
        signing_key = mock.Mock(key=private_key.public_key())
        _jwks_client.cache_clear()
        with mock.patch("accounts.auth.jwt.PyJWKClient") as client_cls:
            client_cls.return_value.get_signing_key_from_jwt.return_value = signing_key
            response = self.client.get("/api/me", headers={"Authorization": f"Bearer {token}"})
            client_cls.assert_called_once_with(
                "https://proj.supabase.co/auth/v1/.well-known/jwks.json", cache_keys=True, lifespan=3600
            )
        _jwks_client.cache_clear()
        self.assertEqual(response.status_code, 200)
        self.assertTrue(User.objects.filter(supabase_sub="es-sub").exists())


class DevUserAuthTests(TestCase):
    def setUp(self) -> None:
        self.persona = User.objects.create(username="demo_rayan", display_name="Rayan", is_test=True)
        self.real = User.objects.create(username="real", display_name="Real")

    @override_settings(DEBUG=True, DEV_AUTH_ENABLED=True)
    def test_dev_header_works_for_test_personas_only(self) -> None:
        ok = self.client.get("/api/me", headers={"X-Dev-User": "demo_rayan"})
        self.assertEqual(ok.json()["display_name"], "Rayan")
        self.assertEqual(self.client.get("/api/me", headers={"X-Dev-User": "real"}).status_code, 401)

    @override_settings(DEBUG=False, DEV_AUTH_ENABLED=True)
    def test_dev_header_ignored_when_debug_off(self) -> None:
        self.assertEqual(self.client.get("/api/me", headers={"X-Dev-User": "demo_rayan"}).status_code, 401)

    @override_settings(DEBUG=False, DEV_AUTH_ENABLED=False, PERSONA_SIGNIN=True)
    def test_a_demo_server_lets_test_personas_sign_in_without_debug(self) -> None:
        """The deployed hackathon server (PERSONA_SIGNIN): the stage app signs in as demo_rayan; a real account can't."""
        self.assertEqual(
            self.client.get("/api/me", headers={"X-Dev-User": "demo_rayan"}).json()["display_name"], "Rayan"
        )
        self.assertEqual(self.client.get("/api/me", headers={"X-Dev-User": "real"}).status_code, 401)


@override_settings(SUPABASE_JWT_SECRET=SECRET, SUPABASE_URL="", SUPABASE_JWKS_URL="")
class TokenRefreshTests(TestCase):
    def test_expired_then_refreshed_token_carries_on(self) -> None:
        """SID-124: an expired session gets a clean 401; the refreshed token works for the same user."""
        expired = self.client.get("/api/me", headers={"Authorization": f"Bearer {make_token(exp_in=-60)}"})
        self.assertEqual((expired.status_code, expired.json()["error"]["code"]), (401, "UNAUTHENTICATED"))
        fresh = self.client.get("/api/me", headers={"Authorization": f"Bearer {make_token()}"})
        self.assertEqual(fresh.status_code, 200)
        self.assertEqual(User.objects.filter(supabase_sub="7f1c-sub").count(), 1)
