import shutil
import subprocess
from unittest import skipUnless

from django.conf import settings
from django.test import SimpleTestCase

HAS_GIT = shutil.which("git") is not None and (settings.REPO_ROOT / ".git").exists()


@skipUnless(HAS_GIT, "needs the git checkout (runs in CI)")
class MoneyCopyTests(SimpleTestCase):
    """SID-94: money is Stripe test mode at most, never presented as funds held in trust."""

    def test_no_file_in_the_repo_uses_the_forbidden_word(self) -> None:
        word = "esc" + "row"  # spelled in two parts so this file doesn't match itself
        found = subprocess.run(
            ["git", "grep", "-l", "-i", word, "--", ".", ":(exclude)*.lock", ":(exclude)*package-lock.json"],
            cwd=settings.REPO_ROOT,
            capture_output=True,
            text=True,
        )
        self.assertEqual(found.stdout.split(), [], f"'{word}' appears in these files; say 'Stripe test mode' instead")
