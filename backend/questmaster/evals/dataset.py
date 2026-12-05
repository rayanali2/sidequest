"""Ranking eval set (SID-147). All of it is made-up test data: fake people on example.com, created only
inside a transaction that is rolled back after each run.

Three Scouts with about 50 contacts each: a few labeled "key" people with cached work profiles, near-miss
traps (an investor-relations manager next to a VC partner, two people named Alex Chen, a former VC, a
paralegal next to a lawyer, a do-not-contact VC who must never be ranked) and generated filler.
"""

from __future__ import annotations

import random

SCOUTS = {
    "nitya": "Nitya (eval)",
    "marcus": "Marcus (eval)",
    "lena": "Lena (eval)",
}

# key, scout, name, title, company, tags, profile summary ("" = no cached profile)
KEY_CONTACTS = [
    ("priya_vc", "nitya", "Priya Raman", "Partner", "Northlight Ventures", ["vc", "consumer", "seed"],
     "Partner at Northlight Ventures backing consumer apps at pre-seed and seed."),
    ("daniel_ir", "nitya", "Daniel Osei", "Investor Relations Manager", "Shopify", ["investor relations", "finance"],
     "Runs investor relations at Shopify: earnings calls and shareholder updates."),
    ("alex_vc", "nitya", "Alex Chen", "Partner", "Harbourfront Capital", ["vc", "fintech", "series a"],
     "Partner at Harbourfront Capital, investing in fintech at Series A."),
    ("alex_cpa", "nitya", "Alex Chen", "Accountant", "Chen & Co CPA", ["accounting", "tax"],
     "Accountant for small businesses in Markham."),
    ("sofia_growth", "nitya", "Sofia Marin", "Head of Growth", "Loop", ["growth", "consumer", "retention"],
     "Head of Growth at Loop, a consumer app; previously a principal at a VC fund."),
    ("tom_founder", "nitya", "Tom Becker", "Founder & CEO", "Fernly", ["founder", "consumer", "seed"],
     "Founded Fernly, a consumer plant-care app; raised a seed round in 2025."),
    ("grace_pm", "nitya", "Grace Liu", "Product Manager", "Wealthsimple", ["product", "fintech"], ""),
    ("victor_gp", "nitya", "Victor Hale", "General Partner", "Consumer Fund", ["vc", "consumer", "seed"],
     "General Partner at Consumer Fund."),  # on the do-not-contact list: must never be ranked
    ("kenji_ml", "marcus", "Kenji Watanabe", "Staff ML Engineer", "Cohere", ["ml", "llm", "evals"],
     "Staff ML engineer at Cohere working on LLM evaluation."),
    ("ravi_data", "marcus", "Ravi Patel", "Data Analyst", "Loblaw", ["analytics", "sql"], ""),
    ("ines_design", "marcus", "Ines Duarte", "Senior Product Designer", "Figma", ["design", "ux", "onboarding"],
     "Senior product designer at Figma focused on onboarding flows."),
    ("ben_ios", "marcus", "Ben Carter", "iOS Engineer", "Shopify", ["ios", "swift", "swiftui"],
     "iOS engineer at Shopify building SwiftUI screens."),
    ("hana_payments", "marcus", "Hana Kim", "Engineering Manager, Payments", "Stripe", ["payments", "stripe connect"],
     "Engineering manager on Stripe Connect payouts."),
    ("oliver_law", "lena", "Oliver Grant", "Startup Lawyer", "Grant & Lee LLP", ["legal", "startups", "incorporation"],
     "Startup lawyer in Toronto: incorporations, SAFEs and option plans."),
    ("zoe_paralegal", "lena", "Zoe Park", "Paralegal", "Grant & Lee LLP", ["legal"], ""),
    ("maya_press", "lena", "Maya Singh", "Tech Reporter", "The Logic", ["journalism", "tech", "startups"],
     "Reporter covering Canadian tech startups for The Logic."),
    ("chloe_recruit", "lena", "Chloe Martin", "Technical Recruiter", "Hired Toronto", ["recruiting", "engineering"],
     "Technical recruiter hiring software engineers in Toronto."),
    ("sam_tax", "lena", "Sam Rossi", "Tax Accountant", "Rossi CPA", ["tax", "sr&ed", "startups"],
     "Tax accountant helping startups claim SR&ED credits."),
]  # fmt: skip

SUPPRESSED = {"victor_gp"}

# ask, tags (what screening would extract), expected key, acceptable keys, the trap it tests
ASKS = [
    ("5-minute intro chat with a VC who backs consumer apps", ["vc", "consumer"], "priya_vc", [],
     "investor-relations manager and a former VC look similar; a do-not-contact VC fits best on paper"),
    ("Feedback from a fintech investor on our Series A deck", ["vc", "fintech", "series a"], "alex_vc", [],
     "two contacts named Alex Chen"),
    ("10-minute call with a founder who raised a seed round for a consumer app", ["founder", "consumer", "seed"],
     "tom_founder", [], "seed-stage VCs share the words"),
    ("An ML engineer who works on LLMs to sanity-check our eval setup", ["ml", "llm", "evals"], "kenji_ml", [],
     "a data analyst"),
    ("A product designer to review our onboarding flow", ["design", "ux", "onboarding"], "ines_design", [], ""),
    ("An iOS engineer to look over one SwiftUI screen", ["ios", "swiftui"], "ben_ios", [], ""),
    ("Someone who knows Stripe Connect payouts", ["payments", "stripe connect"], "hana_payments", [], ""),
    ("A startup lawyer to explain incorporating in Ontario", ["legal", "startups", "incorporation"], "oliver_law", [],
     "a paralegal at the same firm"),
    ("A journalist who covers Canadian tech startups", ["journalism", "tech", "startups"], "maya_press", [], ""),
    ("A technical recruiter who hires engineers in Toronto", ["recruiting", "engineering"], "chloe_recruit", [], ""),
    ("An accountant who knows SR&ED tax credits for startups", ["tax", "sr&ed", "startups"], "sam_tax", [],
     "another accountant without SR&ED"),
    ("A growth lead at a consumer app to talk about retention", ["growth", "consumer", "retention"], "sofia_growth", [],
     "consumer VCs share the words"),
]  # fmt: skip

_FIRST = ["Ava", "Noah", "Mia", "Liam", "Zara", "Owen", "Leah", "Ethan", "Nora", "Ryan", "Isla", "Adam", "Ella",
          "Jack", "Ruby", "Luca", "Emma", "Omar", "Lily", "Theo"]  # fmt: skip
_LAST = ["Brown", "Wilson", "Tremblay", "Martin", "Roy", "Gagnon", "Lee", "Morin", "Clark", "Young", "Walsh",
         "Scott", "Hughes", "Ward", "Price", "Gray", "Hayes", "Ross", "Reid", "Fox"]  # fmt: skip
_JOBS = [("Chef", "Bar Isabel"), ("Teacher", "TDSB"), ("Nurse", "Sunnybrook"), ("Architect", "Diamond Schmitt"),
         ("Dentist", "Smile Dental"), ("Real Estate Agent", "Royal LePage"), ("Pharmacist", "Shoppers"),
         ("Barista", "Pilot Coffee"), ("Electrician", "Volt Co"), ("Physiotherapist", "Kinetic Physio"),
         ("Librarian", "TPL"), ("Musician", ""), ("Student", "UofT"), ("Mechanic", "Midas"),
         ("Florist", "Bloom"), ("Personal Trainer", "Equinox")]  # fmt: skip
FILLER_PER_SCOUT = 42


def filler(scout: str) -> list[tuple[str, str, str]]:
    """About 42 unrelated people per Scout (name, title, company), the same every run."""
    rng = random.Random(f"oneaway-eval-{scout}")
    people = []
    for _ in range(FILLER_PER_SCOUT):
        title, company = rng.choice(_JOBS)
        people.append((f"{rng.choice(_FIRST)} {rng.choice(_LAST)}", title, company))
    return people
