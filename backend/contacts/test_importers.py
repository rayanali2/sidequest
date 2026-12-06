import httpx
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase

from accounts.models import User
from contacts import importers
from contacts.importers import ContactRecord, upsert_records
from contacts.models import Contact

# Real-shaped LinkedIn export: note lines, a blank line, then the header.
LINKEDIN_CSV = """Notes:
"When exporting your connection data, you may notice that some of the email addresses are missing. You will only see email addresses for connections who have allowed their connections to see or download their email address using this setting https://www.linkedin.com/psettings/privacy/email. You can learn more here."

First Name,Last Name,URL,Email Address,Company,Position,Connected On
Sofia,Reyes,https://www.linkedin.com/in/sofia-demo,,Example Co (fictional),CEO,05 Dec 2026
Avery,Chen,https://www.linkedin.com/in/avery-demo,avery.demo@example.com,Northlake Ventures (fictional),Partner,01 Jan 2025
,,https://www.linkedin.com/in/nobody,,,,
"""


class LinkedInParserTests(TestCase):
    def test_skips_note_lines_and_maps_columns(self) -> None:
        records, errors = importers.parse_linkedin_csv(LINKEDIN_CSV)
        self.assertEqual([r.display_name for r in records], ["Sofia Reyes", "Avery Chen"])
        sofia = records[0]
        self.assertEqual((sofia.title, sofia.company, sofia.email), ("CEO", "Example Co (fictional)", ""))
        self.assertEqual(sofia.profile_url, "https://www.linkedin.com/in/sofia-demo")
        self.assertEqual(len(errors), 1)
        self.assertEqual(errors[0]["error"], "Missing name.")

    def test_bom_and_windows_newlines(self) -> None:
        raw = ("﻿" + LINKEDIN_CSV.replace("\n", "\r\n")).encode("utf-8")
        records, _ = importers.parse_linkedin_csv(importers.decode_upload(raw))
        self.assertEqual(len(records), 2)

    def test_wrong_file_rejected_with_clear_message(self) -> None:
        with self.assertRaises(importers.ContactImportError):
            importers.parse_linkedin_csv("name,email\nX,x@y.co\n")


class GenericCsvTests(TestCase):
    def test_rows_with_errors_reported_not_dropped_silently(self) -> None:
        text = "name,email,phone,title,tags\nPriya,priya@example.com,,Designer,design;ux\n,a@b.co,,,\nBad,not-an-email,,,\n"
        records, errors = importers.parse_generic_csv(text)
        self.assertEqual([r.display_name for r in records], ["Priya"])
        self.assertEqual(records[0].tags, ["design", "ux"])
        self.assertEqual([e["row"] for e in errors], [3, 4])

    def test_header_required(self) -> None:
        with self.assertRaises(importers.ContactImportError):
            importers.parse_generic_csv("email\nx@y.co\n")


class MergeTests(TestCase):
    def setUp(self) -> None:
        self.scout = User.objects.create(username="liam")

    def test_google_then_linkedin_merge_with_provenance(self) -> None:
        upsert_records(
            self.scout, [ContactRecord("Avery Chen", email="Avery.Demo@example.com", phone="416 555 0123")], "GOOGLE"
        )
        result = upsert_records(
            self.scout,
            [ContactRecord("Avery Chen", email="avery.demo@example.com", title="Partner", company="Northlake")],
            "LINKEDIN",
        )
        self.assertEqual((result.created, result.updated), (0, 1))
        contact = Contact.objects.get()
        self.assertEqual(contact.provenance["email"], "GOOGLE")
        self.assertEqual(contact.provenance["title"], "LINKEDIN")
        self.assertEqual(contact.phone, "+14165550123")
        self.assertIsNotNone(contact.contact_hash)

    def test_name_only_match_merges(self) -> None:
        upsert_records(self.scout, [ContactRecord("Sofia Reyes", email="sofia.demo@example.com")], "GOOGLE")
        upsert_records(self.scout, [ContactRecord("sofia  REYES", title="CEO")], "LINKEDIN")
        self.assertEqual(Contact.objects.count(), 1)
        self.assertEqual(Contact.objects.get().title, "CEO")

    def test_same_name_different_emails_stay_separate(self) -> None:
        upsert_records(self.scout, [ContactRecord("Sam Ortiz", email="sam1@example.com")], "GOOGLE")
        upsert_records(self.scout, [ContactRecord("Sam Ortiz", email="sam2@example.com")], "LINKEDIN")
        self.assertEqual(Contact.objects.count(), 2)

    def test_reimport_is_idempotent(self) -> None:
        records, _ = importers.parse_linkedin_csv(LINKEDIN_CSV)
        upsert_records(self.scout, records, "LINKEDIN")
        again = upsert_records(self.scout, records, "LINKEDIN")
        self.assertEqual((again.created, again.updated, again.unchanged), (0, 0, 2))
        self.assertEqual(Contact.objects.count(), 2)

    def test_other_source_never_overwrites_a_field(self) -> None:
        upsert_records(self.scout, [ContactRecord("Jo", email="jo@example.com", title="CTO")], "MANUAL")
        upsert_records(self.scout, [ContactRecord("Jo", email="jo@example.com", title="Engineer")], "LINKEDIN")
        self.assertEqual(Contact.objects.get().title, "CTO")

    def test_contacts_are_per_owner(self) -> None:
        other = User.objects.create(username="other")
        upsert_records(self.scout, [ContactRecord("Jo", email="jo@example.com")], "GOOGLE")
        upsert_records(other, [ContactRecord("Jo", email="jo@example.com")], "GOOGLE")
        self.assertEqual(Contact.objects.count(), 2)


def google_transport(pages: dict[str, list[dict]], status: int = 200) -> httpx.MockTransport:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers["Authorization"] == "Bearer goog-token"
        if status != 200:
            return httpx.Response(status, json={"error": "nope"})
        key = "connections" if "connections" in request.url.path else "otherContacts"
        page = request.url.params.get("pageToken", "0")
        items = pages[key][int(page)]
        body = {key: items}
        if int(page) + 1 < len(pages[key]):
            body["nextPageToken"] = str(int(page) + 1)
        return httpx.Response(200, json=body)

    return httpx.MockTransport(handler)


class GoogleImportTests(TestCase):
    def test_reads_both_endpoints_with_paging(self) -> None:
        pages = {
            "connections": [
                [{"names": [{"displayName": "Sofia Reyes"}], "emailAddresses": [{"value": "sofia.demo@example.com"}]}],
                [
                    {
                        "names": [{"displayName": "Avery Chen"}],
                        "organizations": [{"name": "Northlake", "title": "Partner"}],
                    }
                ],
            ],
            "otherContacts": [[{"emailAddresses": [{"value": "someone@example.com"}]}, {}]],
        }
        client = httpx.Client(transport=google_transport(pages))
        records = importers.fetch_google_contacts("goog-token", client=client)
        self.assertEqual([r.display_name for r in records], ["Sofia Reyes", "Avery Chen", "someone@example.com"])
        self.assertEqual(records[1].title, "Partner")

    def test_missing_scope_gives_csv_fallback_message(self) -> None:
        client = httpx.Client(transport=google_transport({}, status=403))
        with self.assertRaisesMessage(importers.GoogleImportError, "upload a CSV instead"):
            importers.fetch_google_contacts("goog-token", client=client)


class ContactsApiTests(TestCase):
    def setUp(self) -> None:
        self.scout = User.objects.create(username="liam")
        self.client.force_login(self.scout)

    def test_linkedin_upload_then_summary_and_search(self) -> None:
        upload = SimpleUploadedFile("Connections.csv", LINKEDIN_CSV.encode(), content_type="text/csv")
        result = self.client.post("/api/contacts/import/linkedin", {"file": upload}).json()
        self.assertEqual(result["created"], 2)
        self.assertEqual(len(result["errors"]), 1)
        summary = self.client.get("/api/contacts/summary").json()
        self.assertEqual(summary, {"total": 2, "by_source": {"LINKEDIN": 2}, "enriched": 0})
        found = self.client.get("/api/contacts?search=ventures").json()
        self.assertEqual([c["display_name"] for c in found], ["Avery Chen"])

    def test_wrong_file_is_validation_error(self) -> None:
        upload = SimpleUploadedFile("x.csv", b"name,email\n", content_type="text/csv")
        response = self.client.post("/api/contacts/import/linkedin", {"file": upload})
        self.assertEqual(response.status_code, 400)
        self.assertIn("file", response.json()["error"]["fields"])

    def test_manual_add_validates(self) -> None:
        ok = self.client.post(
            "/api/contacts", {"name": "Jo", "email": "jo@example.com"}, content_type="application/json"
        )
        self.assertEqual(ok.status_code, 201)
        bad = self.client.post("/api/contacts", {"name": "Jo", "phone": "nope"}, content_type="application/json")
        self.assertEqual(bad.status_code, 400)

    def test_google_endpoint_reports_scope_problem(self) -> None:
        from unittest import mock

        with mock.patch(
            "contacts.views.importers.fetch_google_contacts",
            side_effect=importers.GoogleImportError("Google didn't grant access. upload a CSV instead"),
        ):
            response = self.client.post(
                "/api/contacts/import/google", {"provider_token": "x"}, content_type="application/json"
            )
        self.assertEqual(response.status_code, 400)
        self.assertIn("provider_token", response.json()["error"]["fields"])

    def test_requires_sign_in(self) -> None:
        self.client.logout()
        self.assertEqual(self.client.get("/api/contacts").status_code, 401)
