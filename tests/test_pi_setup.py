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

    def setup(self, *args, path=os.defpath):
        result = subprocess.run(
            ["bash", str(self.repo / "bin" / "pi_setup.sh"), *args],
            env={"HOME": str(self.home), "PATH": path},
            text=True, capture_output=True, timeout=10,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        return result.stdout

    def extension_with_lockfile(self):
        ext = self.repo / "pi" / "agent" / "extensions" / "ext"
        ext.mkdir(parents=True)
        (ext / "package.json").write_text("{}\n")
        (ext / "package-lock.json").write_text("{}\n")
        return ext

    def fake_npm(self):
        """An npm on PATH that logs its cwd and args and installs a marker."""
        bin_dir = self.home.parent / "fakebin"
        bin_dir.mkdir()
        log = self.home.parent / "npm.log"
        npm = bin_dir / "npm"
        npm.write_text(
            "#!/bin/sh\n"
            f'echo "$PWD $*" >> "{log}"\n'
            'mkdir -p node_modules && echo "{}" > node_modules/.package-lock.json\n'
        )
        npm.chmod(0o755)
        return f"{bin_dir}{os.pathsep}{os.defpath}", log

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

    def test_extension_deps_installed_once_with_npm_ci(self):
        ext = self.extension_with_lockfile()
        path, log = self.fake_npm()
        output = self.setup(path=path)
        self.assertIn("npm ci  extensions/ext", output)
        self.assertEqual(log.read_text().split("\n")[0], f"{ext} ci --no-audit --no-fund")
        output = self.setup(path=path)
        self.assertIn("ok      extensions/ext deps", output)
        self.assertEqual(len(log.read_text().splitlines()), 1)

    def test_changed_lockfile_reinstalls(self):
        ext = self.extension_with_lockfile()
        path, log = self.fake_npm()
        self.setup(path=path)
        marker = ext / "node_modules" / ".package-lock.json"
        os.utime(marker, (1, 1))
        self.setup(path=path)
        self.assertEqual(len(log.read_text().splitlines()), 2)

    def test_dry_run_does_not_run_npm(self):
        ext = self.extension_with_lockfile()
        path, log = self.fake_npm()
        output = self.setup("--dry-run", path=path)
        self.assertIn(f"would: (cd {ext} && npm ci --no-audit --no-fund)", output)
        self.assertFalse(log.exists())
        self.assertFalse((ext / "node_modules").exists())

    @unittest.skipIf(shutil.which("npm", path=os.defpath), "npm is on the default PATH")
    def test_missing_npm_warns_without_failing(self):
        self.extension_with_lockfile()
        output = self.setup()
        self.assertIn("warn    extensions/ext deps: npm not found", output)


if __name__ == "__main__":
    unittest.main()
