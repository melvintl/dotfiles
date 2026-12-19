"""Claude Code setup uses only a fixture repo and temporary home."""

import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "bin" / "claude_setup.sh"


class ClaudeSetupTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.home = root / "home"
        self.repo = root / "dotfiles"
        self.home.mkdir()
        (self.repo / "bin").mkdir(parents=True)
        (self.repo / "claude").mkdir()
        shutil.copyfile(SCRIPT, self.repo / "bin" / "claude_setup.sh")
        self.src = self.repo / "claude" / "CLAUDE.md"
        self.src.write_text("# shared\n")
        self.link = self.home / ".claude" / "CLAUDE.md"

    def setup(self, *args, env=None, code=0):
        result = subprocess.run(
            ["bash", str(self.repo / "bin" / "claude_setup.sh"), *args],
            env={"HOME": str(self.home), "PATH": os.defpath, **(env or {})},
            text=True, capture_output=True, timeout=10,
        )
        self.assertEqual(result.returncode, code, result.stdout + result.stderr)
        return result.stdout

    def backups(self):
        return list((self.home / ".claude").glob("CLAUDE.md.backup-*"))

    def test_links_and_second_run_is_idempotent(self):
        self.setup()
        self.assertTrue(self.link.is_symlink())
        self.assertEqual(self.link.readlink(), self.src)
        output = self.setup()
        self.assertIn("ok      CLAUDE.md", output)
        self.assertEqual(self.backups(), [])

    def test_existing_file_is_backed_up(self):
        self.link.parent.mkdir()
        self.link.write_text("# old\n")
        self.setup()
        self.assertEqual(self.link.readlink(), self.src)
        backups = self.backups()
        self.assertEqual(len(backups), 1)
        self.assertEqual(backups[0].read_text(), "# old\n")

    def test_dry_run_writes_nothing(self):
        output = self.setup("--dry-run")
        self.assertIn("link    CLAUDE.md", output)
        self.assertEqual(list(self.home.iterdir()), [])

    def test_honours_claude_config_dir(self):
        config = self.home / "alt"
        self.setup(env={"CLAUDE_CONFIG_DIR": str(config)})
        self.assertEqual((config / "CLAUDE.md").readlink(), self.src)
        self.assertFalse(self.link.exists())

    def test_missing_source_fails(self):
        self.src.unlink()
        self.setup(code=1)
        self.assertFalse(self.link.exists())


if __name__ == "__main__":
    unittest.main()
