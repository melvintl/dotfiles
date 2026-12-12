"""Browser toolchain contracts; executable wrappers use fixtures, not Docker."""

import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BROWSER = ROOT / "pi/box/browser"
ENTRYPOINT = ROOT / "pi/box/entrypoint.sh"


class PiBoxBrowserTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.home = self.root / "home"
        self.bin = self.root / "bin"
        self.home.mkdir()
        self.bin.mkdir()
        self.environment = {**os.environ, "HOME": str(self.home),
                            "PATH": str(self.bin) + os.pathsep + os.environ["PATH"]}

    def script(self, name, content):
        script = self.bin / name
        script.write_text(content)
        script.chmod(0o755)
        return script

    def test_playwright_and_its_browser_driver_are_exactly_pinned(self):
        manifest = json.loads((BROWSER / "package.json").read_text())
        lock = json.loads((BROWSER / "package-lock.json").read_text())
        version = manifest["dependencies"]["@playwright/test"]
        self.assertRegex(version, r"^\d+\.\d+\.\d+$")
        self.assertEqual(lock["packages"][""]["dependencies"], manifest["dependencies"])
        for name in ("@playwright/test", "playwright", "playwright-core"):
            self.assertEqual(lock["packages"][f"node_modules/{name}"]["version"], version)
        extensions = json.loads((ROOT / "pi/box/package.json").read_text())
        self.assertNotIn("@playwright/test", extensions["dependencies"])

    def test_chromium_seccomp_keeps_default_deny_and_scoped_exceptions(self):
        profile = json.loads((ROOT / "pi/box/seccomp/chromium.json").read_text())
        self.assertEqual(profile["defaultAction"], "SCMP_ACT_ERRNO")
        self.assertEqual(profile["defaultErrnoRet"], 1)
        exceptions = profile["syscalls"][0]
        self.assertEqual(set(exceptions["names"]), {"clone", "setns", "unshare", "chroot"})
        self.assertEqual(exceptions["action"], "SCMP_ACT_ALLOW")
        unconditional = {name for rule in profile["syscalls"]
                         if rule["action"] == "SCMP_ACT_ALLOW" and not rule.get("args")
                         and not rule.get("includes") for name in rule["names"]}
        for name in ("mount", "bpf", "io_uring_setup", "keyctl", "perf_event_open", "sethostname"):
            self.assertNotIn(name, unconditional)
        self.assertTrue(any(rule["names"] == ["clone3"] and rule["action"] == "SCMP_ACT_ERRNO"
                            and rule["errnoRet"] == 38 for rule in profile["syscalls"]))

    def test_chromium_wrapper_preserves_arguments_and_exit_status(self):
        arguments = self.root / "arguments.json"
        chromium = self.script("fixture chromium", f"#!{shutil.which('python3')}\n"
                               "import json, sys\n"
                               f"open({str(arguments)!r}, 'w').write(json.dumps(sys.argv[1:]))\n"
                               "sys.exit(23)\n")
        node_log = self.root / "node.json"
        self.script("node", f"#!{shutil.which('python3')}\n"
                    "import json, sys\n"
                    f"open({str(node_log)!r}, 'w').write(json.dumps(sys.argv[1:]))\n"
                    f"print({str(chromium)!r})\n")
        flags = ["--headless", "--user-data-dir=/tmp/profile with spaces", "data:text/html,test"]
        result = subprocess.run(["bash", str(BROWSER / "chromium.sh"), *flags],
                                env=self.environment, capture_output=True, text=True)
        self.assertEqual(result.returncode, 23, result.stderr)
        self.assertEqual(json.loads(arguments.read_text()), flags)
        self.assertEqual(json.loads(node_log.read_text()), ["-p",
                         "require('/opt/pi-box/browser/node_modules/playwright').chromium.executablePath()"])

    def test_failed_browser_resolution_does_not_launch_anything(self):
        self.script("node", "#!/bin/sh\nexit 7\n")
        result = subprocess.run(["bash", str(BROWSER / "chromium.sh"), "--version"],
                                env=self.environment, capture_output=True, text=True)
        self.assertEqual(result.returncode, 7)

    def test_exec_runs_cli_without_pi_initialization_or_shell_expansion(self):
        arguments = self.root / "arguments.json"
        cli = self.script("fixture-cli", f"#!{shutil.which('python3')}\n"
                          "import json, sys\n"
                          f"open({str(arguments)!r}, 'w').write(json.dumps(sys.argv[1:]))\n"
                          "sys.exit(19)\n")
        flags = ["argument with spaces", "$(not-a-command); untouched", "--help"]
        result = subprocess.run(["bash", str(ENTRYPOINT), "--exec", str(cli), *flags],
                                env=self.environment, capture_output=True, text=True)
        self.assertEqual(result.returncode, 19, result.stderr)
        self.assertEqual(json.loads(arguments.read_text()), flags)
        self.assertEqual(list(self.home.iterdir()), [])

    def test_entrypoint_rejects_exec_without_command(self):
        result = subprocess.run(["bash", str(ENTRYPOINT), "--exec"],
                                env=self.environment, capture_output=True, text=True)
        self.assertEqual(result.returncode, 2)
        self.assertIn("--exec requires a command", result.stderr)
        self.assertEqual(list(self.home.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
