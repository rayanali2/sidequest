"""The check that model-written text names only what it was given."""

from django.test import SimpleTestCase

from questmaster.grounding import grounded_in

FACTS = '{"requester": "Rayan", "scout": "Adarsh", "helper": "Runbo", "minutes": 1, "reward": "$16.00 CAD Helper / $4.00 CAD Scout"}'
EVERYDAY = {"The", "CAD", "Helper", "Scout", "Stripe"}


def ok(text: str, **kwargs) -> bool:
    return grounded_in(text, FACTS, everyday=EVERYDAY, **kwargs)


class GroundingTests(SimpleTestCase):
    def test_names_and_numbers_from_the_facts_pass(self) -> None:
        self.assertTrue(ok("Rayan asked and Adarsh vouched for Runbo. The $16.00 CAD goes to Runbo."))

    def test_a_name_or_number_that_was_not_given_fails(self) -> None:
        self.assertFalse(ok("Rayan asked and Adarsh vouched for Priya."))
        self.assertFalse(ok("Rayan asked and it took 7 minutes."))
        self.assertFalse(ok("Rayan asked. The $25.00 CAD goes to Runbo.", skip_first=True))

    def test_a_word_that_only_opens_a_sentence_is_not_taken_for_a_name(self) -> None:
        # Seen with a live model: a good summary was thrown away because "Rewards" opened a sentence.
        text = "Rayan asked and Adarsh vouched for Runbo. Rewards were $16.00 CAD and $4.00 CAD. Completed in 1 minute."
        self.assertTrue(ok(text, skip_first=True))
        self.assertFalse(ok(text))  # callers that did not ask for it keep the strict rule

    def test_an_invented_person_opening_a_sentence_still_fails(self) -> None:
        self.assertFalse(ok("Rayan asked. Priya vouched for Runbo.", skip_first=True))
        self.assertFalse(ok("Priya helped Rayan.", skip_first=True))
        # ...and anywhere else in a sentence, as before.
        self.assertFalse(ok("Rayan asked. Then Priya vouched for Runbo.", skip_first=True))
