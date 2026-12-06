from django.test import TestCase

from accounts.models import User
from contacts import identity
from contacts.models import Contact, Suppression


class IdentityTests(TestCase):
    def test_phone_formats_normalize_to_same_e164(self) -> None:
        self.assertEqual(identity.normalize_phone("(416) 555-0100"), "+14165550100")
        self.assertEqual(identity.normalize_phone("+1 416 555 0100"), "+14165550100")
        self.assertIsNone(identity.normalize_phone("not a phone"))
        self.assertIsNone(identity.normalize_phone(""))

    def test_email_case_insensitive_hash(self) -> None:
        self.assertEqual(
            identity.primary_hash("Sofia@Example.com ", None), identity.primary_hash("sofia@example.com", None)
        )

    def test_no_identifiers_means_no_hash(self) -> None:
        self.assertIsNone(identity.primary_hash(None, None))
        self.assertEqual(identity.identifier_hashes("", ""), [])

    def test_email_and_phone_hashes_differ(self) -> None:
        hashes = identity.identifier_hashes("a@b.co", "+14165550100")
        self.assertEqual(len(hashes), 2)
        self.assertNotEqual(hashes[0], hashes[1])


class ContactTests(TestCase):
    def setUp(self) -> None:
        self.scout = User.objects.create(username="liam")

    def test_save_normalizes_and_hashes(self) -> None:
        contact = Contact.objects.create(
            owner=self.scout,
            source=Contact.Source.GOOGLE,
            display_name="Sofia Reyes",
            email="SOFIA@example.com",
            phone="(416) 555-0100",
        )
        self.assertEqual(contact.email, "sofia@example.com")
        self.assertEqual(contact.phone, "+14165550100")
        self.assertEqual(contact.contact_hash, identity.primary_hash("sofia@example.com", None))

    def test_linkedin_only_row_has_null_hash(self) -> None:
        contact = Contact.objects.create(owner=self.scout, source=Contact.Source.LINKEDIN, display_name="No Email")
        self.assertIsNone(contact.contact_hash)
        self.assertFalse(Suppression.is_suppressed(contact.identifier_hashes()))


class SuppressionTests(TestCase):
    def test_suppress_covers_every_identifier_and_is_idempotent(self) -> None:
        self.assertEqual(Suppression.suppress("sofia@example.com", "(416) 555-0100"), 2)
        self.assertEqual(Suppression.suppress("Sofia@Example.com", "+14165550100"), 0)
        self.assertTrue(Suppression.is_suppressed(identity.identifier_hashes(None, "416-555-0100")))

    def test_survives_contact_deletion(self) -> None:
        scout = User.objects.create(username="scout")
        contact = Contact.objects.create(owner=scout, source="MANUAL", display_name="X", email="x@y.co")
        Suppression.suppress(contact.email, None)
        contact.delete()
        self.assertTrue(Suppression.is_suppressed(identity.identifier_hashes("x@y.co", None)))
