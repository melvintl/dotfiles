"""Pi setup launcher wiring uses only a fixture repo and temporary home."""

import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "bin" / "pi_setup.sh"


class PiSetupTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.home = root / "home"
        self.repo = root / "dotfiles"
        self.home.mkdir()
        (self.repo / "bin").mkdir(parents=True)
        (self.repo / "pi" / "agent").mkdir(parents=True)
        shutil.copyfile(SCRIPT, self.repo / "bin" / "pi_setup.sh")
        self.launcher = self.repo / "bin" / "pi-box.sh"
        self.launcher.write_text("#!/usr/bin/env bash\n")
        self.link = self.home / ".local" / "bin" / "pi-box"

    def setup(self, *args):
        result = subprocess.run(
            ["bash", str(self.repo / "bin" / "pi_setup.sh"), *args],
            env={"HOME": str(self.home), "PATH": os.defpath},
            text=True, capture_output=True, timeout=10,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        return result.stdout

    def test_launcher_is_linked_and_second_run_is_idempotent(self):
        self.setup()
        self.assertTrue(self.link.is_symlink())
        self.assertEqual(self.link.readlink(), self.launcher)
        output = self.setup()
        self.assertIn("ok      pi-box launcher", output)
        self.assertNotIn("backup  pi-box", output)
        self.assertFalse(list((self.home / ".pi").glob("agent.backup-*")))

    def test_old_launcher_link_is_backed_up(self):
        self.link.parent.mkdir(parents=True)
        previous = Path("/old/agent-skills/bin/pi-box.sh")
        self.link.symlink_to(previous)
        self.setup()
        self.assertEqual(self.link.readlink(), self.launcher)
        # Python 3.11 glob with a literal final component hides dangling links.
        backups = [directory / "pi-box" for directory in (self.home / ".pi").glob("agent.backup-*")
                   if (directory / "pi-box").is_symlink()]
        self.assertEqual(len(backups), 1)
        self.assertEqual(backups[0].readlink(), previous)

    def test_dry_run_writes_nothing(self):
        output = self.setup("--dry-run")
        self.assertIn("link    pi-box launcher", output)
        self.assertEqual(list(self.home.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
