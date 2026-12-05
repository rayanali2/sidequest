"""A cheap, strict check that model text only names things it was given (stand-in vouches, summaries).

Every number, and every capitalized word that isn't an everyday one, must appear in the source text.
Anything doubtful fails, and the caller uses its template instead.
"""

from __future__ import annotations

import re

_WORD = re.compile(r"[A-Za-z0-9][\w'&.-]*")
_SENTENCE_END = re.compile(r"[.!?:][\"'”’)]*\s+$")
# What people do in a quest. A sentence that opens with an unknown capitalized word and then one of these
# reads as an invented person ("Priya vouched ..."), not as an ordinary word ("Rewards were ...").
_PERSON_VERBS = frozenset(
    "asked vouched helped confirmed said met introduced accepted declined picked sent answered agreed "
    "referred scouted connected showed did offered joined replied recommended suggested stepped".split()
)


def grounded_in(text: str, source: str, *, everyday: set[str], skip_first: bool = False) -> bool:
    """`skip_first`: the first word of each sentence is capitalized by grammar, so it needn't be a name
    and is let through unless it reads as a person acting. Numbers are always checked."""
    source = source.lower()
    words = list(_WORD.finditer(text))
    for index, match in enumerate(words):
        word = match.group()
        plain = word.strip(".'")
        bare = re.sub(r"'s$", "", plain.lower())
        if any(ch.isdigit() for ch in word) and bare not in source:
            return False
        if not word[0].isupper() or plain in everyday or bare in source:
            continue
        opens_sentence = index == 0 or bool(_SENTENCE_END.search(text[: match.start()]))
        following = words[index + 1].group().lower().strip(".,'") if index + 1 < len(words) else ""
        if skip_first and opens_sentence and following not in _PERSON_VERBS:
            continue
        return False
    return True
