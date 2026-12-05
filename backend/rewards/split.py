"""The 80/20 reward split (SID-92). One pure function shared by the create-screen preview and the
ledger, so they can never disagree.

Rounding rule (same as agent/src/money.ts): the Scout's share is rounded DOWN to a whole cent and
the Helper keeps the remainder, so the parts always add up exactly (e.g. 99¢ → Helper 80¢, Scout 19¢).
"""

from __future__ import annotations

from dataclasses import dataclass

DEFAULT_HELPER_SHARE_PCT = 80


class SplitError(ValueError):
    pass


def money_text(cents: int, currency: str) -> str:
    """e.g. 2000, "CAD" -> "$20.00 CAD"."""
    return f"${cents / 100:,.2f} {currency}"


@dataclass(frozen=True)
class Split:
    total_cents: int
    helper_cents: int
    scout_cents: int
    currency: str
    helper_share_pct: int

    def as_dict(self) -> dict:
        return {
            "total_cents": self.total_cents,
            "helper_cents": self.helper_cents,
            "scout_cents": self.scout_cents,
            "currency": self.currency,
            "helper_share_pct": self.helper_share_pct,
            "simulated": True,
        }


def _check_currency(currency: str) -> str:
    if not isinstance(currency, str) or len(currency) != 3 or not currency.isalpha():
        raise SplitError(f"Currency must be a 3-letter ISO code, got {currency!r}.")
    return currency.upper()


def split_reward(total_cents: int, currency: str, helper_share_pct: int = DEFAULT_HELPER_SHARE_PCT) -> Split:
    if isinstance(total_cents, bool) or not isinstance(total_cents, int) or total_cents < 0:
        raise SplitError("Reward must be a whole, non-negative number of cents.")
    if isinstance(helper_share_pct, bool) or not isinstance(helper_share_pct, int) or not 0 <= helper_share_pct <= 100:
        raise SplitError("Helper share must be a whole percentage from 0 to 100.")
    scout = total_cents * (100 - helper_share_pct) // 100
    split = Split(total_cents, total_cents - scout, scout, _check_currency(currency), helper_share_pct)
    check_allocation(split.total_cents, [split.helper_cents, split.scout_cents])
    return split


def check_allocation(total_cents: int, parts: list[int]) -> None:
    """Refuse any allocation whose parts don't add up to the bounty exactly."""
    if any(p < 0 for p in parts) or sum(parts) != total_cents:
        raise SplitError(f"Allocation {parts} doesn't add up to {total_cents} cents.")
