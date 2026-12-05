"""The search client's request and what it makes of the answer. No network: httpx.MockTransport."""

import json

import httpx
from django.test import SimpleTestCase, override_settings

from questmaster import web


@override_settings(EXA_API_KEY="exa-test", BRAVE_SEARCH_API_KEY="")
class ExaSearchTests(SimpleTestCase):
    def search(self, results: list[dict]) -> tuple[list[dict], dict]:
        sent = {}

        def answer(request: httpx.Request) -> httpx.Response:
            sent.update(json.loads(request.content), key=request.headers["x-api-key"], url=str(request.url))
            return httpx.Response(200, json={"results": results})

        with httpx.Client(transport=httpx.MockTransport(answer)) as client:
            return web.web_search("Avery Chen Northlake Ventures partner", client=client), sent

    def test_asks_for_page_text_or_every_snippet_is_empty(self) -> None:
        # Seen against the real API: without `contents.text`, Exa answers with titles and links only.
        text = "Avery Chen is a partner at\n  Northlake Ventures. " + "x" * 400
        items, sent = self.search([{"url": "https://example.com/team", "title": "Team", "text": text}])
        self.assertEqual(sent["url"], "https://api.exa.ai/search")
        self.assertEqual(sent["contents"], {"text": {"maxCharacters": web.SNIPPET_CHARS}})
        self.assertTrue(items[0]["snippet"].startswith("Avery Chen is a partner at Northlake Ventures."))
        self.assertLessEqual(len(items[0]["snippet"]), web.SNIPPET_CHARS)

    def test_a_result_with_no_text_still_comes_back_and_blocked_sites_do_not(self) -> None:
        items, _ = self.search(
            [
                {"url": "https://example.com/about", "title": "About"},
                {"url": "https://www.spokeo.com/someone", "title": "Someone", "text": "a people-finder page"},
            ]
        )
        self.assertEqual([(item["url"], item["snippet"]) for item in items], [("https://example.com/about", "")])
