"""Image bootstrap tests use temporary homes, never Docker or real credentials."""

import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
INIT = ROOT / "pi" / "box" / "init.mjs"
MANIFEST = ROOT / "pi" / "box" / "package.json"
NODE = shutil.which("node")


@unittest.skipUnless(NODE, "node is required for Pi Box initialization tests")
class PiBoxInitTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.home = self.root / "home"
        self.image = self.root / "image"
        self.agent = self.home / ".pi" / "agent"
        self.agent.mkdir(parents=True)
        self.image.mkdir()
        shutil.copyfile(MANIFEST, self.image / "package.json")
        self.names = list(json.loads(MANIFEST.read_text())["dependencies"])
        for name in self.names:
            package = self.image / "node_modules" / name
            package.mkdir(parents=True)
            (package / "package.json").write_text(json.dumps({"name": name}))
        (self.image / "extensions").mkdir()
        (self.image / "extensions" / "clear.ts").write_text("// image clear\n")
        self.settings = self.agent / "settings.json"
        self.clear = self.agent / "extensions" / "clear.ts"

    def initialize(self, check=True):
        result = subprocess.run(
            [NODE, "--input-type=module", "-e",
             "const [file, home, image] = process.argv.slice(1); "
             "const {initialize} = await import(file); "
             "console.log(JSON.stringify(initialize(home, image)));",
             INIT.as_uri(), str(self.home), str(self.image)],
            capture_output=True, text=True,
        )
        if check:
            self.assertEqual(result.returncode, 0, result.stderr)
            return json.loads(result.stdout)
        return result

    def saved(self):
        return json.loads(self.settings.read_text())

    def sources(self):
        return [str(self.image / "node_modules" / name) for name in self.names]

    def test_fresh_home_uses_image_packages_and_clear(self):
        self.initialize()
        self.assertEqual(self.saved()["packages"], self.sources())
        self.assertTrue(self.clear.is_symlink())
        self.assertEqual(self.clear.read_text(), "// image clear\n")
        self.assertFalse((self.agent / "auth.json").exists())

    def test_migration_preserves_settings_and_unrelated_packages(self):
        original = {
            "theme": "custom", "defaultModel": "chosen-model",
            "packages": ["npm:other", "npm:pi-web-access@0.48.0", "npm:pi-subagents", "npm:pi-context-view"],
        }
        self.settings.write_text(json.dumps(original))
        self.initialize()
        self.assertEqual(self.saved(), {**original, "packages": ["npm:other", *self.sources()]})
        backups = list((self.agent / "pi-box-backups").glob("settings.json.*"))
        self.assertEqual(len(backups), 1)
        self.assertEqual(json.loads(backups[0].read_text()), original)

    def test_resource_filters_are_preserved(self):
        entry = {"source": "npm:pi-subagents", "skills": [], "extensions": ["./bundle/index.js"]}
        self.settings.write_text(json.dumps({"packages": [entry]}))
        self.initialize()
        self.assertEqual(self.saved()["packages"][0], {
            **entry, "source": str(self.image / "node_modules" / "pi-subagents"),
        })

    def test_old_clear_is_backed_up_not_deleted(self):
        self.clear.parent.mkdir()
        self.clear.write_text("// previous custom clear\n")
        self.initialize()
        backups = list((self.agent / "pi-box-backups").glob("clear.ts.*"))
        self.assertEqual(len(backups), 1)
        self.assertEqual(backups[0].read_text(), "// previous custom clear\n")
        self.assertEqual(self.clear.read_text(), "// image clear\n")

    def test_second_start_is_idempotent(self):
        self.initialize()
        before = self.settings.stat().st_mtime_ns
        self.assertEqual(self.initialize(), {"settingsChanged": False, "clearChanged": False})
        self.assertEqual(self.settings.stat().st_mtime_ns, before)
        self.assertFalse((self.agent / "pi-box-backups").exists())

    def test_auth_and_session_data_are_untouched(self):
        auth = self.agent / "auth.json"
        auth.write_text("fixture credential data: not JSON")
        session = self.agent / "sessions" / "fixture.jsonl"
        session.parent.mkdir()
        session.write_text("fixture session data")
        self.initialize()
        self.assertEqual(auth.read_text(), "fixture credential data: not JSON")
        self.assertEqual(session.read_text(), "fixture session data")

    def test_invalid_settings_are_not_overwritten(self):
        for content in ("not json", "[]", '{"packages": {}}'):
            self.settings.write_text(content)
            result = self.initialize(check=False)
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(self.settings.read_text(), content)
            self.assertFalse(self.clear.exists())

    def test_old_and_new_package_declarations_do_not_duplicate(self):
        self.settings.write_text(json.dumps({"packages": [
            "npm:pi-web-access", self.sources()[0], "npm:pi-web-access@0.48.0",
        ]}))
        self.initialize()
        self.assertEqual(self.saved()["packages"], self.sources())

    def test_filtered_duplicates_survive_unfiltered_entries_in_either_order(self):
        filtered = {"source": self.sources()[0], "extensions": [], "skills": []}
        for entries in (["npm:pi-web-access", filtered], [filtered, "npm:pi-web-access"]):
            self.settings.write_text(json.dumps({"packages": entries}))
            self.initialize()
            self.assertEqual(self.saved()["packages"][0], filtered)
            self.assertEqual(len(self.saved()["packages"]), len(self.names))

    def test_duplicate_object_declarations_preserve_all_filter_fields(self):
        self.settings.write_text(json.dumps({"packages": [
            {"source": "npm:pi-web-access", "extensions": []},
            {"source": self.sources()[0], "skills": []},
        ]}))
        self.initialize()
        self.assertEqual(self.saved()["packages"][0], {
            "source": self.sources()[0], "extensions": [], "skills": [],
        })

    @unittest.skipUnless(shutil.which("flock"), "flock is required for parallel entrypoint test")
    def test_parallel_container_starts_share_one_safe_migration(self):
        # Execute the real entrypoint against fixture paths with a harmless Pi.
        (self.image / "init.mjs").write_text(INIT.read_text().replace(
            '"/opt/pi-box"', json.dumps(str(self.image))
        ))
        entrypoint = self.root / "entrypoint.sh"
        entrypoint.write_text((ROOT / "pi" / "box" / "entrypoint.sh").read_text().replace(
            "/opt/pi-box", str(self.image)
        ))
        binary_dir = self.root / "bin"
        binary_dir.mkdir()
        pi = binary_dir / "pi"
        pi.write_text("#!/bin/sh\nexit 0\n")
        pi.chmod(0o755)
        environment = {**os.environ, "HOME": str(self.home),
                       "PATH": str(binary_dir) + os.pathsep + os.environ["PATH"]}
        children = [subprocess.Popen(
            ["bash", str(entrypoint)], env=environment,
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
        ) for _ in range(12)]
        try:
            for child in children:
                output, error = child.communicate(timeout=30)
                self.assertEqual(child.returncode, 0, output + error)
        finally:
            for child in children:
                if child.poll() is None:
                    child.kill()
                child.communicate()
        self.assertEqual(self.saved()["packages"], self.sources())
        self.assertEqual(self.clear.read_text(), "// image clear\n")
        self.assertFalse((self.agent / "pi-box-backups").exists())

    def test_missing_image_resource_fails_before_changing_settings(self):
        (self.image / "extensions" / "clear.ts").unlink()
        result = self.initialize(check=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(self.settings.exists())


if __name__ == "__main__":
    unittest.main()
