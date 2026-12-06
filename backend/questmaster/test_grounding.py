"""The check that model-written text names only what it was given."""

from django.test import SimpleTestCase

from questmaster.grounding import grounded_in

FACTS = '{"requester": "Emma", "scout": "Liam", "helper": "Sofia", "minutes": 1, "reward": "$16.00 CAD Helper / $4.00 CAD Scout"}'
EVERYDAY = {"The", "CAD", "Helper", "Scout", "Stripe"}


def ok(text: str, **kwargs) -> bool:
    return grounded_in(text, FACTS, everyday=EVERYDAY, **kwargs)


class GroundingTests(SimpleTestCase):
    def test_names_and_numbers_from_the_facts_pass(self) -> None:
        self.assertTrue(ok("Emma asked and Liam vouched for Sofia. The $16.00 CAD goes to Sofia."))

    def test_a_name_or_number_that_was_not_given_fails(self) -> None:
        self.assertFalse(ok("Emma asked and Liam vouched for Priya."))
        self.assertFalse(ok("Emma asked and it took 7 minutes."))
        self.assertFalse(ok("Emma asked. The $25.00 CAD goes to Sofia.", skip_first=True))

    def test_a_word_that_only_opens_a_sentence_is_not_taken_for_a_name(self) -> None:
        # Seen with a live model: a good summary was thrown away because "Rewards" opened a sentence.
        text = "Emma asked and Liam vouched for Sofia. Rewards were $16.00 CAD and $4.00 CAD. Completed in 1 minute."
        self.assertTrue(ok(text, skip_first=True))
        self.assertFalse(ok(text))  # callers that did not ask for it keep the strict rule

    def test_an_invented_person_opening_a_sentence_still_fails(self) -> None:
        self.assertFalse(ok("Emma asked. Priya vouched for Sofia.", skip_first=True))
        self.assertFalse(ok("Priya helped Emma.", skip_first=True))
        # ...and anywhere else in a sentence, as before.
        self.assertFalse(ok("Emma asked. Then Priya vouched for Sofia.", skip_first=True))
