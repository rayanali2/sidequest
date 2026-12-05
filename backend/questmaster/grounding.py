"""A cheap, strict check that model text only names things it was given (stand-in vouches, summaries).

Every number, and every capitalized word that isn't an everyday one, must appear in the source text.
Anything doubtful fails, and the caller uses its template instead.
"""

from __future__ import annotations

import re

_WORD = re.compile(r"[A-Za-z0-9][\w'&.-]*")


def grounded_in(text: str, source: str, *, everyday: set[str], skip_first: bool = False) -> bool:
    source = source.lower()
    for index, word in enumerate(_WORD.findall(text)):
        plain = word.strip(".'")
        bare = re.sub(r"'s$", "", plain.lower())
        if any(ch.isdigit() for ch in word) and bare not in source:
            return False
        if skip_first and index == 0:
            continue
        if word[0].isupper() and plain not in everyday and bare not in source:
            return False
    return True
