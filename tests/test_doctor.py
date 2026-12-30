"""Offline doctor regression tests: isolated PATH/HOME, no real app startup."""

import os
from pathlib import Path
import shlex
import shutil
import subprocess
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]


class DoctorTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="dotfiles-doctor-")
        self.addCleanup(self.tmp.cleanup)
        self.base = Path(self.tmp.name)
        self.home = self.base / "home"
        self.home.mkdir()
        self.tools = self.base / "bin"
        self.tools.mkdir()
        self.calls = self.base / "calls"
        self.make = shutil.which("make")
        self.assertIsNotNone(self.make)
        # Only the portable utilities doctor needs; host applications cannot
        # leak into the fixture, regardless of what CI/the developer installed.
        for cmd in ("bash", "dirname", "date", "awk", "readlink", "cmp"):
            source = shutil.which(cmd)
            self.assertIsNotNone(source, cmd)
            (self.tools / cmd).symlink_to(source)
        self.env = {
            "HOME": str(self.home),
            "PATH": str(self.tools),
            "LC_ALL": "C",
            # List every check; test_quiet_by_default covers the default.
            "VERBOSE": "1",
            "AGENT_SKILLS_DIR": str(self.base / "no-agent-skills"),
        }

    def stub(self, cmd, output, code=0, stderr=""):
        flag = "-V" if cmd == "tmux" else "--version"
        path = self.tools / cmd
        path.write_text(
            "#!/bin/sh\n"
            f"printf '%s\\n' {shlex.quote(cmd)} \"$*\" >> {shlex.quote(str(self.calls))}\n"
            f"[ \"$#\" = 1 ] && [ \"$1\" = {shlex.quote(flag)} ] || exit 99\n"
            f"printf '%s' {shlex.quote(stderr)} >&2\n"
            f"printf '%s\\n' {shlex.quote(output)}\nexit {code}\n"
        )
        path.chmod(0o755)

    def snapshot(self):
        return {
            str(p.relative_to(self.home)): (
                p.lstat().st_mode,
                p.lstat().st_mtime_ns,
                os.readlink(p) if p.is_symlink() else p.read_bytes() if p.is_file() else None,
            )
            for p in [self.home, *self.home.rglob("*")]
        }

    def doctor(self):
        before = self.snapshot()
        result = subprocess.run(
            [self.make, "--no-print-directory", "-s", "doctor"],
            cwd=ROOT, env=self.env, text=True, capture_output=True, timeout=15,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(result.stderr, "")
        self.assertEqual(self.snapshot(), before, "doctor changed HOME")
        self.assertIn("==> copied configs", result.stdout)
        self.assertIn("\ndoctor: ", result.stdout)  # report completes
        return result.stdout

    def test_absent_tools(self):
        output = self.doctor()
        for cmd, minimum in (("nvim", "0.12.0"), ("tmux", "3.5"),
                             ("fzf", "0.48.0"), ("tree-sitter", "0.26.1")):
            self.assertIn(f"warn: {cmd} not found (>= {minimum};", output)
        self.assertIn("skip: stylua not found (optional repo development; no minimum specified", output)
        for cmd in ("terraform", "terraform-ls", "tflint"):
            self.assertIn(f"skip: {cmd} not found (optional)", output)
        self.assertIn("skip: voxtype not found (optional)", output)
        self.assertIn("warn: git not found", output)
        self.assertIn("cargo install tree-sitter-cli (not npm", output)
        self.assertIn("install/upgrade tmux >= 3.5 (brew install tmux / apt install tmux", output)
        self.assertIn("install/upgrade fzf >= 0.48 (brew install fzf; Linux upstream install: see INSTALL.md)", output)
        self.assertFalse(self.calls.exists())

    def test_minimum_and_newer_versions(self):
        for versions in (
            ("0.12.0", "3.5", "0.48.0", "0.26.1", "2.4.0"),
            ("0.12.0-dev-123+abc", "3.5a", "0.60.3", "0.26.2", "2.5.0"),
            ("1.0.0", "10.1", "1.0.0", "1.0.0", "10.0.0"),
            ("0.12.10", "3.10", "0.100.0", "0.26.10", "2.4.1"),
        ):
            with self.subTest(versions=versions):
                nvim, tmux, fzf, tree, stylua = versions
                for cmd, raw in (("nvim", f"NVIM v{nvim}\nBuild type: Release"),
                                 ("tmux", f"tmux {tmux}"),
                                 ("fzf", f"{fzf} (abc123)"),
                                 ("tree-sitter", f"tree-sitter {tree} (abc123)"),
                                 ("stylua", f"stylua {stylua}")):
                    self.stub(cmd, raw)
                output = self.doctor()
                for cmd, version in zip(("nvim", "tmux", "fzf", "tree-sitter", "stylua"), versions):
                    self.assertIn(f"ok: {cmd} {version} (", output)
                self.assertNotIn("legacy fallback", output)

    def test_two_part_fzf_versions(self):
        for raw, version in (("0.48", "0.48"), ("0.48 (build)", "0.48"),
                             ("0.100", "0.100"), ("1.0", "1.0")):
            with self.subTest(raw=raw):
                self.stub("fzf", raw)
                output = self.doctor()
                self.assertIn(f"ok: fzf {version} (>= 0.48.0;", output)
                self.assertNotIn("legacy fallback", output)
        for raw in ("0.29", "0.29 (debian)"):
            with self.subTest(raw=raw):
                self.stub("fzf", raw)
                output = self.doctor()
                self.assertIn("warn: fzf 0.29 (>= 0.48.0;", output)
                self.assertIn("install/upgrade fzf", output)
                (self.home / ".fzf.zsh").write_text("exit 73\n")
                output = self.doctor()
                self.assertIn("ok: fzf 0.29 (>= 0.48.0;", output)
                self.assertIn("legacy fallback ~/.fzf.zsh available", output)
                (self.home / ".fzf.zsh").unlink()

    def test_version_stdout_with_stderr_warnings(self):
        for cmd, raw, version in (
            ("nvim", "NVIM v0.12.0", "0.12.0"),
            ("tmux", "tmux 3.5a", "3.5a"),
            ("fzf", "0.48", "0.48"),
            ("tree-sitter", "tree-sitter 0.26.1", "0.26.1"),
            ("stylua", "stylua 2.4.0", "2.4.0"),
        ):
            with self.subTest(cmd=cmd):
                self.stub(cmd, raw, stderr="loader warning before version\\n")
                output = self.doctor()
                self.assertIn(f"ok: {cmd} {version} (", output)
                self.assertNotIn("loader warning", output)
                # Valid-looking stdout must not override a failed exit status.
                self.stub(cmd, raw, code=1, stderr="loader warning\\n")
                self.assertIn(f"warn: {cmd} version probe failed", self.doctor())
        self.stub("fzf", "", stderr="0.48\\n")
        self.assertIn("warn: fzf version unknown", self.doctor())

    def test_old_prereleases_use_minimum_check_first(self):
        for cmd, raw, version in (
            ("nvim", "NVIM v0.11.0-rc1", "0.11.0-rc1"),
            ("tmux", "tmux 3.4-rc1", "3.4-rc1"),
            ("fzf", "0.29-beta.1 (debian)", "0.29-beta.1"),
            ("tree-sitter", "tree-sitter 0.26.0-rc.1", "0.26.0-rc.1"),
        ):
            with self.subTest(cmd=cmd):
                self.stub(cmd, raw)
                output = self.doctor()
                line = next(line for line in output.splitlines() if line.startswith(f"warn: {cmd} "))
                self.assertIn(f"warn: {cmd} {version} (>=", line)
                self.assertNotIn("prerelease compatibility unverified", line)
                self.assertIn("install", line)
        (self.home / ".fzf.zsh").write_text("exit 73\n")
        self.assertIn("ok: fzf 0.29-beta.1", self.doctor())
        self.assertIn("legacy fallback ~/.fzf.zsh available", self.doctor())

    def test_old_versions_and_legacy_fzf(self):
        for cmd, raw in (("nvim", "NVIM v0.11.5"), ("tmux", "tmux 3.1c"),
                         ("fzf", "0.47.0 (old)"), ("tree-sitter", "tree-sitter 0.26.0")):
            self.stub(cmd, raw)
        output = self.doctor()
        for cmd in ("nvim", "tmux", "fzf", "tree-sitter"):
            self.assertIn(f"warn: {cmd} ", output)
        self.assertIn("upgrade tmux", output)
        self.assertIn("upgrade fzf", output)
        self.assertIn("install Neovim >= 0.12", output)
        # The old header claimed 3.2, but extended-keys-format needs 3.5.
        for version in ("3.2", "3.2a", "3.3a", "3.4"):
            self.stub("tmux", f"tmux {version}")
            self.assertIn(f"warn: tmux {version} (>= 3.5;", self.doctor())
        # Must be checked, not sourced; the real rc uses -f, too.
        (self.home / ".fzf.zsh").write_text("exit 73\n")
        output = self.doctor()
        self.assertIn("ok: fzf 0.47.0", output)
        self.assertIn("legacy fallback ~/.fzf.zsh available", output)
        (self.tools / "fzf").unlink()
        self.assertIn("warn: fzf not found", self.doctor())

    def test_unparseable_empty_and_failed_probes(self):
        for raw, code in (("", 0), ("broken 9.99.99", 0), ("0.48.bad", 0),
                          ("0.48.0.1", 0), ("0.48.0oops", 0),
                          ("0.48.0", 7), ("cannot run", 2)):
            with self.subTest(raw=raw, code=code):
                self.stub("fzf", raw, code)
                output = self.doctor()
                expected = "probe failed" if code else "unknown"
                self.assertIn(f"warn: fzf version {expected}", output)
                self.assertNotIn("ok: fzf", output)
        for cmd, raw in (("nvim", "NVIM vgarbage"), ("tmux", "tmux next-3.7"),
                         ("tree-sitter", "tree-sitter unknown"), ("stylua", "stylua ?")):
            self.stub(cmd, raw)
        output = self.doctor()
        for cmd in ("nvim", "tmux", "tree-sitter", "stylua"):
            self.assertIn(f"warn: {cmd} version unknown", output)

    def test_prereleases_and_optional_stylua(self):
        for cmd, raw in (("nvim", "NVIM v0.12.0-rc1"), ("tmux", "tmux 3.5-rc1"),
                         ("fzf", "0.48.0-beta.1"), ("tree-sitter", "tree-sitter 0.26.1-rc.1")):
            self.stub(cmd, raw)
        self.stub("stylua", "stylua 0.1.0")  # optional; not compared to CI's pin
        output = self.doctor()
        for cmd in ("nvim", "tmux", "fzf", "tree-sitter"):
            self.assertIn(f"warn: {cmd} ", output)
            self.assertNotIn(f"ok: {cmd} ", output)
        self.assertEqual(output.count("prerelease compatibility unverified"), 4)
        self.assertIn("ok: stylua 0.1.0 (optional repo development; no minimum specified", output)
        self.stub("nvim", "NVIM v0.12.0-nightly+abc")
        self.stub("tmux", "tmux 3.5a")
        self.stub("fzf", "0.48.0+build.1")
        self.assertIn("ok: nvim 0.12.0-nightly+abc", self.doctor())
        self.assertIn("ok: tmux 3.5a", self.doctor())
        self.assertIn("ok: fzf 0.48.0+build.1", self.doctor())

    def test_nvim_probe_does_not_create_its_log(self):
        # Real Neovim opens its log even for --version; doctor() asserts that
        # HOME is unchanged, so this stub fails the run if the log is not
        # redirected.
        (self.tools / "nvim").write_text(
            "#!/bin/sh\n"
            '[ "${NVIM_LOG_FILE-}" = /dev/null ] || : > "$HOME/nvim.log"\n'
            "echo 'NVIM v0.12.0'\n"
        )
        (self.tools / "nvim").chmod(0o755)
        self.assertIn("ok: nvim 0.12.0 (", self.doctor())

    def test_only_nvim_is_probed_with_nvim_log_file(self):
        # Any other tool sees the environment unchanged.
        for cmd, raw in (("tmux", "tmux 3.5"), ("fzf", "0.48.0"),
                         ("tree-sitter", "tree-sitter 0.26.1"), ("stylua", "stylua 2.4.0")):
            (self.tools / cmd).write_text(
                "#!/bin/sh\n"
                '[ -z "${NVIM_LOG_FILE+set}" ] || exit 9\n'
                f"echo {shlex.quote(raw)}\n"
            )
            (self.tools / cmd).chmod(0o755)
        output = self.doctor()
        self.assertNotIn("version probe failed", output)
        for cmd in ("tmux", "fzf", "tree-sitter", "stylua"):
            self.assertIn(f"ok: {cmd} ", output)

    def test_all_probes_fail_without_stopping(self):
        for cmd, raw in (("nvim", "NVIM v0.12.0"), ("tmux", "tmux 3.3a"),
                         ("fzf", "0.48.0"), ("tree-sitter", "tree-sitter 0.26.1"),
                         ("stylua", "stylua 2.4.0")):
            self.stub(cmd, raw, 1)
        output = self.doctor()
        for cmd in ("nvim", "tmux", "fzf", "tree-sitter", "stylua"):
            self.assertIn(f"warn: {cmd} version probe failed", output)
            self.assertNotIn(f"ok: {cmd}", output)
        self.assertEqual(self.calls.read_text().splitlines(), [
            "nvim", "--version", "tmux", "-V", "fzf", "--version",
            "tree-sitter", "--version", "stylua", "--version",
        ])

    def test_quiet_by_default(self):
        (self.home / ".bashrc").symlink_to(ROOT / ".bashrc")
        (self.home / ".gitconfig").write_text("local config\n")
        self.stub("nvim", "NVIM v0.12.0")
        verbose = self.doctor()
        self.assertIn("skip: tflint not found", verbose)
        self.assertNotIn("VERBOSE=1", verbose)
        del self.env["VERBOSE"]
        output = self.doctor()
        lines = output.splitlines()
        self.assertFalse([line for line in lines if line.startswith(("ok:", "skip:"))])
        self.assertIn(f"warn: {self.home}/.gitconfig exists but does not link", output)
        self.assertIn(f"missing: {self.home}/.gitignore -> ", output)
        self.assertIn("warn: tmux not found", output)
        # Unlisted lines are tallied under their section.
        start = lines.index("==> dotfiles repo")
        self.assertEqual(lines[start + 1:start + 4], [
            "missing: ~/.dotfiles.env (created by setup; exports DOTFILES_DIR)",
            "    1 ok", "==> links"])
        self.assertEqual(lines[-2], "    1 ok, 4 optional not installed")
        # The last line counts every check, listed or not.
        counts = {s: sum(line.startswith(f"{s}: ") for line in verbose.splitlines())
                  for s in ("ok", "warn", "missing", "skip")}
        self.assertEqual(lines[-1], (
            f"doctor: {counts['ok']} ok, {counts['warn']} warn, "
            f"{counts['missing']} missing, {counts['skip']} optional not installed"
            " (make doctor VERBOSE=1 lists them all)"))
        self.assertEqual(verbose.splitlines()[-1], lines[-1].split(" (make")[0])
        self.assertGreater(counts["missing"], 0)

    def test_verbose_accepts_any_value(self):
        self.stub("nvim", "NVIM v0.12.0")
        for value, verbose in (("true", True), ("08", True), ("yes", True), ("TRUE", True),
                               ("false", False), ("FALSE", False), ("No", False),
                               ("off", False), ("0", False), ("", False)):
            with self.subTest(value=value):
                self.env["VERBOSE"] = value
                # doctor() asserts exit 0, an empty stderr and the summary line.
                lines = self.doctor().splitlines()
                self.assertEqual("ok: nvim 0.12.0 (>= 0.12.0; Neovim config / nvim-treesitter)" in lines,
                                 verbose)
                self.assertEqual(lines[-1].endswith(" (make doctor VERBOSE=1 lists them all)"),
                                 not verbose)

    def test_verbose_accepts_any_value_in_setup(self):
        # skip() uses the same test in the setup modes; a dry run writes nothing.
        (self.home / ".bashrc").symlink_to(ROOT / ".bashrc")
        before = self.snapshot()
        for value, verbose in (("true", True), ("08", True), ("false", False)):
            with self.subTest(value=value):
                result = subprocess.run(
                    ["bash", str(ROOT / "bin/quick_setup.sh"), "--links-only", "--dry-run"],
                    cwd=ROOT, env={**self.env, "VERBOSE": value},
                    text=True, capture_output=True, timeout=15,
                )
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                self.assertEqual(result.stderr, "")
                lines = result.stdout.splitlines()
                self.assertEqual(">> ~/.bashrc already links to .bashrc" in lines, verbose)
                self.assertEqual(lines[-1].startswith(">> 1 already in place (-v lists them), "),
                                 not verbose)
                self.assertEqual(self.snapshot(), before, "dry run changed HOME")

    def agent_skills(self, script):
        repo = self.base / "agent-skills"
        (repo / "bin").mkdir(parents=True, exist_ok=True)
        (repo / "bin/link.sh").write_text(script)
        self.env["AGENT_SKILLS_DIR"] = str(repo)
        for verbose in (True, False):
            self.env.pop("VERBOSE", None)
            if verbose:
                self.env["VERBOSE"] = "1"
            lines = self.doctor().splitlines()
            section = lines[lines.index("==> agent skills") + 1:lines.index("==> tools")]
            yield verbose, section, lines[-1]

    def test_agent_skills_report_is_counted(self):
        script = (
            "printf '%s\\n' 'ok             claude  claims' 'ok             pi      tldr' "
            "'not linked     pi      example problem(s)' 'blocked        claude  notes (not a link)' "
            "'  relink by hand: notes' '' 'note: bin is not on PATH' "
            "\"2 problem(s); run 'make link' to fix them\"\nexit 1\n"
        )
        shown = [
            "not linked     pi      example problem(s)",
            "blocked        claude  notes (not a link)",
            "  relink by hand: notes",
            "note: bin is not on PATH",
            "2 problem(s); run 'make link' to fix them",
        ]
        totals = set()
        for verbose, section, total in self.agent_skills(script):
            with self.subTest(verbose=verbose):
                if verbose:
                    self.assertEqual(section, [
                        "ok             claude  claims", "ok             pi      tldr", *shown])
                else:
                    self.assertEqual(section, [*shown, "    2 ok"])
                totals.add(total.split(" (make")[0])
        self.assertEqual(len(totals), 1)
        # Baseline with no agent-skills repo: one warning, and two fewer ok.
        self.env["AGENT_SKILLS_DIR"] = str(self.base / "no-agent-skills")
        self.env["VERBOSE"] = "1"
        base = [int(n) for n in self.doctor().splitlines()[-1].split() if n.isdigit()]
        got = [int(n) for n in totals.pop().split() if n.isdigit()]
        self.assertEqual(got, [base[0] + 2, base[1] - 1 + 2, base[2], base[3]])

    def test_agent_skills_clean_report(self):
        script = "echo 'ok             claude  claims'\necho '0 problem(s)'\n"
        for verbose, section, _ in self.agent_skills(script):
            with self.subTest(verbose=verbose):
                self.assertEqual(section, ["ok             claude  claims", "0 problem(s)"]
                                 if verbose else ["    1 ok"])

    def test_agent_skills_unfinished_report_warns(self):
        for script, rows, code in (
            ("exit 7\n", [], 7),
            ("printf '%s' 'blocked pi claims'\nexit 1\n", ["blocked pi claims"], 1),
            ("echo 'ok claude claims'\n", [], 0),
        ):
            for verbose, section, _ in self.agent_skills(script):
                with self.subTest(script=script, verbose=verbose):
                    warning = (f"warn: agent-skills report did not finish (exit {code}); "
                               f"run 'make doctor' in {self.base}/agent-skills")
                    self.assertEqual([line for line in section if not line.startswith(("ok ", "    "))],
                                     [*rows, warning])

    def test_agent_skills_footer_like_lines_do_not_finish_the_report(self):
        warning = ("warn: agent-skills report did not finish (exit {}); "
                   f"run 'make doctor' in {self.base}/agent-skills")
        for name, script, code, shown in (
            # A footer-like row, then the linker dies.
            ("footer not last",
             "echo '0 problem(s)'\necho 'ok claude claims'\nexit 7\n", 7, []),
            ("footer once, not last",
             "echo '1 problem(s)'\necho 'ok claude claims'\nexit 1\n", 1, ["1 problem(s)"]),
            ("footer twice",
             "echo \"1 problem(s); run 'make link' to fix them\"\necho 'ok claude claims'\n"
             "echo \"1 problem(s); run 'make link' to fix them\"\nexit 1\n", 1,
             ["1 problem(s); run 'make link' to fix them"] * 2),
            ("no problems but failed",
             "echo 'ok claude claims'\necho '0 problem(s)'\nexit 3\n", 3, []),
            # Not "N problem(s)" alone or followed by ";": an ordinary row.
            ("text after the count",
             "echo 'ok claude claims'\necho '0 problem(s) were expected'\n", 0,
             ["0 problem(s) were expected"]),
        ):
            for verbose, section, _ in self.agent_skills(script):
                with self.subTest(name=name, verbose=verbose):
                    rows = [line for line in section
                            if not line.startswith(("ok ", "    ")) and line != "0 problem(s)"]
                    self.assertEqual(rows, [*shown, warning.format(code)])

    def test_agent_skills_report_with_problems_is_finished(self):
        # What the real linker does: a non-zero count, and exit 1.
        for footer in ("3 problem(s); fix the ones marked blocked or clash by hand", "3 problem(s)"):
            script = f"echo 'ok claude claims'\necho 'stale pi old'\necho {shlex.quote(footer)}\n\nexit 1\n"
            for verbose, section, _ in self.agent_skills(script):
                with self.subTest(footer=footer, verbose=verbose):
                    self.assertEqual([line for line in section if not line.startswith(("ok ", "    "))],
                                     ["stale pi old", footer])

    def test_agent_skills_tab_and_crlf_lines(self):
        script = (
            "printf '%s\\r\\n' 'ok             claude  claims' 'blocked        pi      notes' "
            "'\trelink by hand: notes' '  not carried over: old' '' ' \t ' 'note: not on PATH' "
            "'1 problem(s)'\n"
            "printf ' \\t \\n\\r\\n'\nexit 1\n"
        )
        shown = [
            "blocked        pi      notes",
            "\trelink by hand: notes",
            "  not carried over: old",
            "note: not on PATH",
            # Bare, so an unstripped carriage return would make it a row.
            "1 problem(s)",
        ]
        totals = set()
        for verbose, section, total in self.agent_skills(script):
            with self.subTest(verbose=verbose):
                self.assertEqual(section, ["ok             claude  claims", *shown]
                                 if verbose else [*shown, "    1 ok"])
                totals.add(total.split(" (make")[0])
        self.assertEqual(len(totals), 1)
        # Against no agent-skills repo (one warning): one ok more, and the one
        # problem row in place of that warning.
        self.env["AGENT_SKILLS_DIR"] = str(self.base / "no-agent-skills")
        self.env["VERBOSE"] = "1"
        base = [int(n) for n in self.doctor().splitlines()[-1].split() if n.isdigit()]
        got = [int(n) for n in totals.pop().split() if n.isdigit()]
        self.assertEqual(got, [base[0] + 1, base[1], base[2], base[3]])

    def test_existing_link_and_copy_diagnostics(self):
        (self.home / ".bashrc").symlink_to(ROOT / ".bashrc")
        (self.home / ".gitconfig").write_text("local config\n")
        (self.home / ".gitignore").symlink_to(self.home / "missing-target")
        config = self.home / ".config"
        (config / "yamllint").mkdir(parents=True)
        shutil.copyfile(ROOT / ".config/yamllint/config", config / "yamllint/config")
        (config / "pgcli").mkdir()
        (config / "pgcli/config").write_text("different\n")
        (config / "tmux").mkdir()
        (config / "tmux/tmux.conf").write_text("# managed elsewhere\n")
        output = self.doctor()
        self.assertIn(f"ok: {self.home}/.bashrc -> {ROOT}/.bashrc", output)
        self.assertIn(f"warn: {self.home}/.gitconfig exists but does not link", output)
        self.assertIn(f"warn: {self.home}/.gitignore exists but does not link", output)
        self.assertIn(f"ok: {config}/yamllint/config matches", output)
        self.assertIn(f"warn: {config}/pgcli/config exists but differs", output)
        self.assertIn("setup leaves ~/.tmux.conf alone", output)
        self.assertIn("==> agent skills", output)
        self.assertIn("warn: no agent-skills repo", output)


if __name__ == "__main__":
    unittest.main()
