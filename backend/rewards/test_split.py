from django.test import SimpleTestCase

from rewards.split import SplitError, check_allocation, split_reward


class SplitTests(SimpleTestCase):
    def test_demo_amount(self) -> None:
        split = split_reward(2000, "cad")
        self.assertEqual((split.helper_cents, split.scout_cents, split.currency), (1600, 400, "CAD"))
        self.assertTrue(split.as_dict()["simulated"])

    def test_parts_always_sum_to_total(self) -> None:
        for total in [0, 1, 2, 3, 99, 101, 1999, 2000, 2501, 10**9 + 7]:
            for pct in (0, 1, 33, 80, 99, 100):
                split = split_reward(total, "CAD", pct)
                self.assertEqual(split.helper_cents + split.scout_cents, total)
                self.assertGreaterEqual(split.scout_cents, 0)

    def test_rounding_rule_scout_rounds_down_helper_keeps_remainder(self) -> None:
        split = split_reward(99, "CAD")
        self.assertEqual((split.helper_cents, split.scout_cents), (80, 19))
        self.assertEqual((split_reward(1, "CAD").helper_cents, split_reward(1, "CAD").scout_cents), (1, 0))

    def test_free_quest(self) -> None:
        split = split_reward(0, "CAD")
        self.assertEqual((split.helper_cents, split.scout_cents), (0, 0))

    def test_rejects_bad_input(self) -> None:
        for args in [(-1, "CAD"), (10.5, "CAD"), (True, "CAD"), (100, "CA"), (100, "C4D"), (100, "CAD", 101)]:
            with self.assertRaises(SplitError, msg=str(args)):
                split_reward(*args)

    def test_mismatched_allocation_rejected(self) -> None:
        check_allocation(2000, [1600, 400])
        with self.assertRaises(SplitError):
            check_allocation(2000, [1600, 401])
        with self.assertRaises(SplitError):
            check_allocation(2000, [2100, -100])
