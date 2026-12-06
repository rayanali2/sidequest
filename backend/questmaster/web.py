"""Public web search + page fetch for the ranking agent and enrichment, with guardrails (SID-146, SID-145).

Work information only: people-finder / data-broker sites and personal social networks are blocked,
bare personal-name queries are refused, and fetched text is returned as untrusted data. Provider:
Exa (EXA_API_KEY) or Brave Search (BRAVE_SEARCH_API_KEY). Without a key, search reports itself off.
"""

from __future__ import annotations

import html
import re
from urllib.parse import urlparse

import httpx
from django.conf import settings

BLOCKED_DOMAINS = {
    # people-finder / data brokers
    "spokeo.com", "whitepages.com", "beenverified.com", "truepeoplesearch.com", "fastpeoplesearch.com",
    "intelius.com", "peoplefinders.com", "mylife.com", "radaris.com", "instantcheckmate.com", "truthfinder.com",
    "peekyou.com", "pipl.com", "zabasearch.com", "411.com", "anywho.com", "ussearch.com", "thatsthem.com",
    "clustrmaps.com", "familytreenow.com", "nuwber.com", "addresses.com", "rocketreach.co", "zoominfo.com",
    "apollo.io", "lusha.com", "contactout.com", "signalhire.com", "hunter.io", "canada411.ca",
    # personal social accounts
    "facebook.com", "instagram.com", "tiktok.com", "snapchat.com", "threads.net",
}  # fmt: skip
MAX_RESULTS = 5
SNIPPET_CHARS = 300
MAX_PAGE_CHARS = 4000
_TAG = re.compile(r"<(script|style)[^>]*>.*?</\1>|<[^>]+>", re.S | re.I)


class SearchError(Exception):
    pass


class RateLimited(SearchError):
    """The search provider said slow down (HTTP 429): stop this batch and resume later."""


def domain_blocked(url: str) -> bool:
    host = (urlparse(url).hostname or "").lower()
    return any(host == d or host.endswith("." + d) for d in BLOCKED_DOMAINS)


def looks_like_bare_name(query: str) -> bool:
    """A query that is only a person's name (e.g. "Sofia Reyes") is refused: add a company or role."""
    words = query.strip().split()
    return 1 <= len(words) <= 3 and all(w[:1].isupper() and w.isalpha() for w in words)


def search_configured() -> bool:
    return bool(settings.EXA_API_KEY or settings.BRAVE_SEARCH_API_KEY)


def web_search(query: str, client: httpx.Client | None = None) -> list[dict]:
    if looks_like_bare_name(query):
        raise SearchError("Add a company or role to the search; bare names aren't allowed.")
    if not search_configured():
        raise SearchError("Web search isn't configured.")
    own = client is None
    client = client or httpx.Client(timeout=8)
    try:
        if settings.EXA_API_KEY:
            response = client.post(
                "https://api.exa.ai/search",
                headers={"x-api-key": settings.EXA_API_KEY},
                # Exa returns only a title and a link unless the page text is asked for. Without it every
                # snippet was empty, so a contact's name and company could only ever match in a title.
                json={
                    "query": query,
                    "numResults": MAX_RESULTS + 3,
                    "contents": {"text": {"maxCharacters": SNIPPET_CHARS}},
                },
            )
            response.raise_for_status()
            items = [
                {
                    "url": r.get("url", ""),
                    "title": r.get("title") or "",
                    "snippet": " ".join((r.get("text") or "").split())[:SNIPPET_CHARS],
                }
                for r in response.json().get("results", [])
            ]
        else:
            response = client.get(
                "https://api.search.brave.com/res/v1/web/search",
                headers={"X-Subscription-Token": settings.BRAVE_SEARCH_API_KEY, "Accept": "application/json"},
                params={"q": query, "count": MAX_RESULTS + 3},
            )
            response.raise_for_status()
            items = [{"url": r.get("url", ""), "title": r.get("title") or "", "snippet": r.get("description") or ""}
                     for r in response.json().get("web", {}).get("results", [])]  # fmt: skip
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code == 429:
            raise RateLimited("Web search is rate limited; try again later.") from exc
        raise SearchError(f"Web search failed (HTTP {exc.response.status_code}).") from exc
    except httpx.HTTPError as exc:
        raise SearchError(f"Web search failed ({type(exc).__name__}).") from exc
    finally:
        if own:
            client.close()
    return [i for i in items if i["url"] and not domain_blocked(i["url"])][:MAX_RESULTS]


def fetch_page(url: str, client: httpx.Client | None = None) -> str:
    if domain_blocked(url) or urlparse(url).scheme not in ("http", "https"):
        raise SearchError("That page isn't allowed.")
    own = client is None
    client = client or httpx.Client(timeout=8, follow_redirects=True)
    try:
        response = client.get(url, headers={"User-Agent": "OneAway/0.1 (work-info lookup)"})
        response.raise_for_status()
    except httpx.HTTPError as exc:
        raise SearchError(f"Couldn't fetch the page ({type(exc).__name__}).") from exc
    finally:
        if own:
            client.close()
    text = html.unescape(_TAG.sub(" ", response.text))
    return " ".join(text.split())[:MAX_PAGE_CHARS]
