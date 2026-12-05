"""Contact importers for Scout onboarding (SID-56 manual/CSV, SID-57 LinkedIn, SID-58 Google, SID-59 merge).

Each importer turns its input into ContactRecords; `upsert_records` merges them into the Scout's
contacts: match by normalized email first, then by normalized full name (never when both sides have
different emails), fill fields with per-field provenance, and never create duplicates on re-import.
Unknown stays empty: importers never guess a title, company or relationship.
"""

from __future__ import annotations

import csv
import io
from dataclasses import dataclass, field

import httpx
from django.db import transaction

from accounts.models import User
from contacts import identity
from contacts.models import Contact

FIELDS = ("email", "phone", "title", "company", "profile_url")
MAX_ROWS = 20_000


@dataclass
class ContactRecord:
    display_name: str
    email: str = ""
    phone: str = ""
    title: str = ""
    company: str = ""
    profile_url: str = ""
    tags: list[str] = field(default_factory=list)


@dataclass
class ImportResult:
    created: int = 0
    updated: int = 0
    unchanged: int = 0
    errors: list[dict] = field(default_factory=list)

    def as_dict(self) -> dict:
        return {"created": self.created, "updated": self.updated, "unchanged": self.unchanged, "errors": self.errors}


class ContactImportError(Exception):
    """Raised for a whole-file problem (wrong format, missing header). Message is safe to show."""


def decode_upload(raw: bytes) -> str:
    for encoding in ("utf-8-sig", "cp1252", "latin-1"):
        try:
            return raw.decode(encoding)
        except UnicodeDecodeError:
            continue
    raise ContactImportError("Couldn't read this file. Save it as CSV (UTF-8) and try again.")


# --- LinkedIn Connections.csv (SID-57) ---------------------------------------------------------------

LINKEDIN_HEADER = "first name,last name"


def parse_linkedin_csv(text: str) -> tuple[list[ContactRecord], list[dict]]:
    """LinkedIn's export starts with a few note lines ("Notes:", a paragraph, a blank line) before
    the real header `First Name,Last Name,URL,Email Address,Company,Position,Connected On`."""
    lines = text.splitlines()
    start = next((i for i, line in enumerate(lines) if line.strip().lower().startswith(LINKEDIN_HEADER)), None)
    if start is None:
        raise ContactImportError(
            "This doesn't look like LinkedIn's Connections.csv (no 'First Name,Last Name' header)."
        )
    reader = csv.DictReader(io.StringIO("\n".join(lines[start:])))
    records, errors = [], []
    for row_number, row in enumerate(reader, start=start + 2):
        if row_number - start > MAX_ROWS:
            errors.append({"row": row_number, "error": f"Stopped after {MAX_ROWS} rows."})
            break
        row = {(k or "").strip().lower(): (v or "").strip() for k, v in row.items()}
        name = " ".join(part for part in (row.get("first name"), row.get("last name")) if part)
        if not name:
            errors.append({"row": row_number, "error": "Missing name."})
            continue
        records.append(
            ContactRecord(
                display_name=name,
                email=row.get("email address", ""),
                title=row.get("position", ""),
                company=row.get("company", ""),
                profile_url=row.get("url", ""),
            )
        )
    return records, errors


# --- Generic CSV / manual (SID-56) ---------------------------------------------------------------------

GENERIC_COLUMNS = ("name", "email", "phone", "title", "company", "profile_url", "tags")
GENERIC_HEADER_HELP = "name,email,phone,title,company,profile_url,tags (tags separated by ';'; only name is required)"


def parse_generic_csv(text: str) -> tuple[list[ContactRecord], list[dict]]:
    reader = csv.DictReader(io.StringIO(text))
    header = [h.strip().lower() for h in (reader.fieldnames or [])]
    if "name" not in header:
        raise ContactImportError(
            f"The first row must be a header with at least 'name'. Expected: {GENERIC_HEADER_HELP}."
        )
    records, errors = [], []
    for row_number, row in enumerate(reader, start=2):
        if row_number > MAX_ROWS + 1:
            errors.append({"row": row_number, "error": f"Stopped after {MAX_ROWS} rows."})
            break
        row = {(k or "").strip().lower(): (v or "").strip() for k, v in row.items() if k}
        record, error = validate_record(row)
        if error:
            errors.append({"row": row_number, "error": error})
        else:
            records.append(record)
    return records, errors


def validate_record(row: dict) -> tuple[ContactRecord | None, str | None]:
    name = (row.get("name") or row.get("display_name") or "").strip()
    if not name:
        return None, "Missing name."
    email = (row.get("email") or "").strip()
    if email and not identity.normalize_email(email):
        return None, f"'{email}' isn't a valid email."
    phone = (row.get("phone") or "").strip()
    if phone and not identity.normalize_phone(phone):
        return None, f"'{phone}' isn't a valid phone number."
    tags = row.get("tags") or []
    if isinstance(tags, str):
        tags = [t.strip() for t in tags.split(";") if t.strip()]
    return (
        ContactRecord(
            display_name=name[:200],
            email=email,
            phone=phone,
            title=(row.get("title") or "")[:200],
            company=(row.get("company") or "")[:200],
            profile_url=(row.get("profile_url") or "")[:200],
            tags=[str(t)[:40] for t in tags][:20],
        ),
        None,
    )


# --- Google People API (SID-58) ------------------------------------------------------------------------

PEOPLE_API = "https://people.googleapis.com/v1"


class GoogleImportError(ContactImportError):
    pass


def _google_get(client: httpx.Client, url: str, token: str, params: dict) -> dict:
    response = client.get(url, params=params, headers={"Authorization": f"Bearer {token}"}, timeout=15)
    if response.status_code in (401, 403):
        raise GoogleImportError(
            "Google didn't grant access to your contacts. Sign in with Google again and allow Contacts, "
            "or upload a CSV instead."
        )
    if response.status_code >= 400:
        raise GoogleImportError("Google Contacts is unavailable right now. Try again, or upload a CSV instead.")
    return response.json()


def _paged(client: httpx.Client, url: str, token: str, params: dict, key: str):
    page_token = None
    for _ in range(100):  # hard stop: 100 pages × 1000 = 100k contacts
        query = params | ({"pageToken": page_token} if page_token else {})
        body = _google_get(client, url, token, query)
        yield from body.get(key, [])
        page_token = body.get("nextPageToken")
        if not page_token:
            return


def _first(person: dict, key: str, field_name: str) -> str:
    for item in person.get(key, []):
        if item.get(field_name):
            return item[field_name]
    return ""


def _person_to_record(person: dict) -> ContactRecord | None:
    name = _first(person, "names", "displayName")
    email = _first(person, "emailAddresses", "value")
    phone = _first(person, "phoneNumbers", "canonicalForm") or _first(person, "phoneNumbers", "value")
    if not name:
        name = email or phone
    if not name:
        return None
    orgs = person.get("organizations", [])
    org = orgs[0] if orgs else {}
    return ContactRecord(
        display_name=name, email=email, phone=phone, title=org.get("title", ""), company=org.get("name", "")
    )


def fetch_google_contacts(provider_token: str, client: httpx.Client | None = None) -> list[ContactRecord]:
    """Read saved contacts and "other contacts" with the Google provider token from Supabase sign-in.
    The token is used once and never stored."""
    own_client = client is None
    client = client or httpx.Client()
    try:
        people = list(
            _paged(
                client,
                f"{PEOPLE_API}/people/me/connections",
                provider_token,
                {"personFields": "names,emailAddresses,phoneNumbers,organizations", "pageSize": 1000},
                "connections",
            )
        )
        people += list(
            _paged(
                client,
                f"{PEOPLE_API}/otherContacts",
                provider_token,
                {"readMask": "names,emailAddresses,phoneNumbers", "pageSize": 1000},
                "otherContacts",
            )
        )
    finally:
        if own_client:
            client.close()
    return [record for person in people if (record := _person_to_record(person))]


# --- Merge (SID-59) ------------------------------------------------------------------------------------


def _find_match(owner_contacts: list[Contact], record: ContactRecord) -> Contact | None:
    email = identity.normalize_email(record.email)
    if email:
        for contact in owner_contacts:
            if contact.email == email:
                return contact
    name = identity.normalize_name(record.display_name)
    for contact in owner_contacts:
        if identity.normalize_name(contact.display_name) != name:
            continue
        # Same name but two different emails = two different people.
        if email and contact.email and contact.email != email:
            continue
        return contact
    return None


def _apply(contact: Contact, record: ContactRecord, source: str) -> bool:
    """Fill empty fields; refresh fields this same source set before. Returns True if anything changed."""
    changed = False
    provenance = dict(contact.provenance or {})
    for name in FIELDS:
        value = getattr(record, name)
        if not value:
            continue
        current = getattr(contact, name)
        if name == "email":
            value = identity.normalize_email(value) or ""
        elif name == "phone":
            value = identity.normalize_phone(value) or value
        if not value or value == current:
            continue
        if current and provenance.get(name) not in (None, source):
            continue  # another source already owns this field; don't overwrite it
        setattr(contact, name, value[:200])
        provenance[name] = source
        changed = True
    tags = sorted(set(contact.tags or []) | set(record.tags))
    if tags != sorted(contact.tags or []):
        contact.tags = tags
        changed = True
    contact.provenance = provenance
    return changed


def upsert_records(owner: User, records: list[ContactRecord], source: str, errors=None) -> ImportResult:
    result = ImportResult(errors=list(errors or []))
    with transaction.atomic():
        existing = list(Contact.objects.select_for_update().filter(owner=owner))
        for record in records:
            match = _find_match(existing, record)
            if match is None:
                contact = Contact(owner=owner, source=source, display_name=record.display_name[:200], provenance={})
                _apply(contact, record, source)
                contact.provenance = contact.provenance | {"display_name": source}
                contact.save()
                existing.append(contact)
                result.created += 1
            elif _apply(match, record, source):
                match.save()
                result.updated += 1
            else:
                result.unchanged += 1
    return result
