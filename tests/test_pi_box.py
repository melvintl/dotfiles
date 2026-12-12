"""Black-box launcher tests; Docker calls are recorded, never executed."""

import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent.parent / "bin" / "pi-box.sh"


class PiBoxTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.project = self.root / "project with spaces"
        self.home = self.root / "home"
        self.bin = self.root / "bin"
        for path in (self.project, self.home, self.bin):
            path.mkdir()
        self.log = self.root / "docker.jsonl"
        docker = self.bin / "docker"
        docker.write_text(
            f"#!{shutil.which('python3')}\n"
            "import json, os, sys\n"
            "with open(os.environ['DOCKER_LOG'], 'a') as log:\n"
            "    log.write(json.dumps(sys.argv[1:]) + '\\n')\n"
            "if sys.argv[1] == 'info':\n"
            "    sys.exit(int(os.environ.get('DOCKER_INFO_EXIT', '0')))\n"
            "if sys.argv[1:3] == ['image', 'inspect']:\n"
            "    sys.exit(int(os.environ.get('DOCKER_IMAGE_EXIT', '0')))\n"
            "if sys.argv[1] == 'build':\n"
            "    sys.exit(int(os.environ.get('DOCKER_BUILD_EXIT', '0')))\n"
            "if sys.argv[1] == 'run':\n"
            "    sys.exit(int(os.environ.get('DOCKER_RUN_EXIT', '0')))\n"
        )
        docker.chmod(0o755)
        # Avoid needing root in CI, while verifying non-default host IDs.
        fake_id = self.bin / "id"
        fake_id.write_text('#!/bin/sh\ncase "$1" in -u) echo 1234;; -g) echo 1235;; esac\n')
        fake_id.chmod(0o755)

    def launch(self, *args, cwd=None, extra_env=None):
        env = {
            **os.environ,
            "HOME": str(self.home),
            "PATH": str(self.bin) + os.pathsep + os.environ["PATH"],
            "DOCKER_LOG": str(self.log),
            "PI_BOX_VERSION": "1.9.1",
            "PI_CODING_AGENT_DIR": "",
            "PI_AGENT_DIR": "",
        }
        env.update(extra_env or {})
        return subprocess.run(
            [shutil.which("bash"), str(SCRIPT), *args],
            cwd=cwd or self.project,
            env=env,
            input="",
            capture_output=True,
            text=True,
        )

    def calls(self):
        return [json.loads(line) for line in self.log.read_text().splitlines()]

    def run_args(self, *args, **kwargs):
        result = self.launch(*args, **kwargs)
        self.assertEqual(result.returncode, 0, result.stderr)
        return self.calls()[-1]

    def test_only_project_and_separate_home_are_mounted(self):
        args = self.run_args()
        mounts = [args[i + 1] for i, value in enumerate(args) if value == "--mount"]
        self.assertEqual(len(mounts), 2)
        self.assertTrue(mounts[0].startswith(f"type=bind,source={self.project},target=/workspace/"))
        self.assertEqual(mounts[1], "type=volume,source=pi-box-home-1234,target=/home/node")
        self.assertNotIn(str(self.home), " ".join(args))
        self.assertNotIn("docker.sock", " ".join(args))

    def make_skill(self, name="portable", root=None):
        directory = (root or self.home / ".pi/agent/skills") / name
        directory.mkdir(parents=True)
        (directory / "SKILL.md").write_text(
            f"---\nname: {name}\ndescription: Test skill\n---\nRead references/example.md.\n"
        )
        (directory / "references").mkdir()
        (directory / "references/example.md").write_text("supporting file\n")
        return directory

    def skill_mounts(self, args):
        return [args[i + 1] for i, value in enumerate(args) if value == "--mount"
                and "target=/mnt/pi-box-skills/" in args[i + 1]]

    def test_host_skills_are_always_mounted_readonly_and_loaded(self):
        skill = self.make_skill()
        agent_skill = self.make_skill("shared", self.home / ".agents/skills")
        args = self.run_args("-p", "task")
        mounts = self.skill_mounts(args)
        self.assertEqual(len(mounts), 2)
        for source, mount in zip((skill, agent_skill), mounts):
            self.assertTrue(mount.startswith(f"type=bind,source={source},target="))
            self.assertTrue(mount.endswith(",readonly"))
            target = mount.split("target=", 1)[1].split(",", 1)[0]
            self.assertIn(target, [args[i + 1] for i, arg in enumerate(args) if arg == "--skill"])
        self.assertEqual(args[-3:], ["--no-approve", "-p", "task"])

    def test_automatic_skill_mounts_do_not_print_startup_noise(self):
        self.make_skill()
        self.make_skill("shared", self.home / ".agents/skills")
        result = self.launch()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, "")
        self.assertEqual(result.stderr, "")
        self.assertEqual(len(self.skill_mounts(self.calls()[-1])), 2)

    def test_skill_symlinks_mount_real_sources_once_not_host_config(self):
        source = self.make_skill("external", self.root / "source skills")
        discovery = self.home / ".pi/agent/skills"
        discovery.mkdir(parents=True)
        (discovery / "linked").symlink_to(source, target_is_directory=True)
        (discovery / "duplicate").symlink_to(source, target_is_directory=True)
        args = self.run_args()
        mounts = self.skill_mounts(args)
        self.assertEqual(len(mounts), 1)
        self.assertTrue(mounts[0].startswith(f"type=bind,source={source},"))
        self.assertFalse(any(f"source={discovery}," in arg for arg in args))
        self.assertFalse(any(f"source={self.home}," in arg for arg in args))

    def test_non_skill_entries_and_broken_links_are_not_mounted(self):
        discovery = self.home / ".pi/agent/skills"
        discovery.mkdir(parents=True)
        (discovery / "broken").symlink_to(self.root / "missing")
        (discovery / "not-a-skill").mkdir()
        self.assertEqual(self.skill_mounts(self.run_args()), [])

    def test_custom_host_agent_directory_is_used_without_forwarding_env(self):
        for variable in ("PI_CODING_AGENT_DIR", "PI_AGENT_DIR"):
            source = self.make_skill(variable.lower(), self.root / variable / "skills")
            args = self.run_args(extra_env={variable: str(source.parent.parent)})
            self.assertEqual(len(self.skill_mounts(args)), 1)
            self.assertTrue(self.skill_mounts(args)[0].startswith(f"type=bind,source={source},"))
            self.assertFalse(any(arg.startswith(f"{variable}=") for arg in args))

    def test_skill_mount_paths_are_validated_before_launch(self):
        source = self.make_skill("bad,comma")
        result = self.launch()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("unsupported", result.stderr)
        self.assertNotIn("run", [call[0] for call in self.calls()])
        self.assertTrue(source.exists())

    def test_skill_paths_are_stable_and_subcommands_stay_first(self):
        self.make_skill()
        first = self.run_args()
        second = self.run_args()
        self.assertEqual(self.skill_mounts(first), self.skill_mounts(second))
        args = self.run_args("auth", "--help")
        self.assertEqual(args[-3:], ["pi-box:1.9.1-1234-1235", "auth", "--help"])
        self.assertNotIn("--skill", args)

    def make_worktree(self, main_name="main checkout"):
        main = self.root / main_name
        git_env = {**os.environ, "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull}

        def git(*args):
            return subprocess.run(
                ["git", *args], env=git_env, capture_output=True, text=True, check=True
            )

        git("init", "--initial-branch=main", str(main))
        git("-C", str(main), "-c", "user.name=Test", "-c", "user.email=test@example.invalid",
            "commit", "--allow-empty", "-m", "fixture")
        git("-C", str(main), "worktree", "add", "-b", "task", str(self.project))
        return main

    def test_linked_worktree_mounts_only_project_and_shared_git_metadata(self):
        main = self.make_worktree()
        args = self.run_args("--", "workmux prompt")
        mounts = [args[i + 1] for i, value in enumerate(args) if value == "--mount"]
        self.assertEqual(len(mounts), 3)
        self.assertIn(f"type=bind,source={self.project},target={self.project}", mounts)
        self.assertIn(f"type=bind,source={main / '.git'},target={main / '.git'}", mounts)
        self.assertFalse(any(value.startswith(f"type=bind,source={main},") for value in mounts))
        self.assertEqual(args[args.index("--workdir") + 1], str(self.project))
        self.assertEqual(args[-2:], ["--", "workmux prompt"])
        self.assertFalse(any(value.startswith("GIT_DIR=") for value in args))

    def test_relative_worktree_git_pointer_is_supported_without_rewriting(self):
        main = self.make_worktree()
        pointer = self.project / ".git"
        git_dir = pointer.read_text().strip().removeprefix("gitdir: ")
        original = f"gitdir: {os.path.relpath(git_dir, self.project)}\n"
        pointer.write_text(original)
        args = self.run_args()
        self.assertIn(f"type=bind,source={main / '.git'},target={main / '.git'}", args)
        self.assertEqual(pointer.read_text(), original)

    def test_host_git_environment_cannot_redirect_worktree_discovery(self):
        main = self.make_worktree()
        args = self.run_args(extra_env={
            "GIT_DIR": "/not-this-checkout",
            "GIT_COMMON_DIR": "/not-this-checkout",
            "GIT_WORK_TREE": "/not-this-checkout",
        })
        self.assertIn(f"type=bind,source={main / '.git'},target={main / '.git'}", args)
        self.assertNotIn("/not-this-checkout", " ".join(args))

    def test_symlinked_git_pointer_is_refused_before_launch(self):
        main = self.make_worktree()
        alias = self.root / "main alias"
        alias.symlink_to(main, target_is_directory=True)
        pointer = self.project / ".git"
        target = Path(pointer.read_text().strip().removeprefix("gitdir: "))
        pointer.write_text(f"gitdir: {alias / '.git/worktrees' / target.name}\n")
        result = self.launch()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("symlinked Git metadata", result.stderr)
        self.assertNotIn("run", [call[0] for call in self.calls()])

    def test_symlinked_git_file_is_refused_before_launch(self):
        self.make_worktree()
        pointer = self.project / ".git"
        outside = self.root / "gitfile"
        pointer.rename(outside)
        pointer.symlink_to(outside)
        result = self.launch()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("symlinked .git", result.stderr)
        self.assertNotIn("run", [call[0] for call in self.calls()])

    def test_symlinked_commondir_pointer_is_refused_before_launch(self):
        main = self.make_worktree()
        alias = self.root / "common alias"
        alias.symlink_to(main / ".git", target_is_directory=True)
        git_dir = Path((self.project / ".git").read_text().strip().removeprefix("gitdir: "))
        (git_dir / "commondir").write_text(str(alias) + "\n")
        result = self.launch()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("symlinked commondir pointers", result.stderr)
        self.assertNotIn("run", [call[0] for call in self.calls()])

    def test_symlinked_commondir_file_is_refused_before_launch(self):
        main = self.make_worktree()
        git_dir = Path((self.project / ".git").read_text().strip().removeprefix("gitdir: "))
        outside = self.root / "commonfile"
        outside.write_text(str(main / ".git") + "\n")
        pointer = git_dir / "commondir"
        pointer.unlink()
        pointer.symlink_to(outside)
        result = self.launch()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("symlinked commondir files", result.stderr)
        self.assertNotIn("run", [call[0] for call in self.calls()])

    def test_unsupported_shared_git_mount_path_is_refused(self):
        self.make_worktree(main_name="main,comma")
        result = self.launch()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("unsupported", result.stderr)
        self.assertNotIn("run", [call[0] for call in self.calls()])

    def test_separate_git_directory_is_not_mounted_implicitly(self):
        external = self.root / "external git"
        subprocess.run(["git", "init", f"--separate-git-dir={external}", str(self.project)],
                       capture_output=True, check=True)
        result = self.launch()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("only for linked worktrees", result.stderr)
        self.assertNotIn("run", [call[0] for call in self.calls()])

    def test_restrictions_non_root_and_non_tty(self):
        args = self.run_args()
        for flag in ("--read-only", "--init", "--interactive", "--rm"):
            self.assertIn(flag, args)
        for flag, value in (("--user", "1234:1235"), ("--cap-drop", "ALL"),
                            ("--security-opt", "no-new-privileges")):
            self.assertEqual(args[args.index(flag) + 1], value)
        self.assertNotIn("--tty", args)
        self.assertNotIn("--privileged", args)
        self.assertNotIn("--network", args)

    def test_browser_runtime_keeps_isolation_and_executable_scratch(self):
        args = self.run_args()
        security = [args[i + 1] for i, value in enumerate(args) if value == "--security-opt"]
        self.assertEqual(security, ["no-new-privileges",
                         f"seccomp={SCRIPT.parent.parent}/pi/box/seccomp/chromium.json"])
        self.assertEqual(args[args.index("--shm-size") + 1], "1g")
        self.assertEqual(args[args.index("--tmpfs") + 1], "/tmp:rw,exec,nosuid,nodev,size=2g")
        self.assertNotIn("--ipc", args)
        self.assertNotIn("--cap-add", args)
        self.assertNotIn("--publish", args)

    def test_exec_passes_command_without_agent_flags_or_expansion(self):
        command = ["--exec", "playwright", "--version", "literal; $(unchanged)"]
        args = self.run_args(*command)
        self.assertEqual(args[-5:], ["pi-box:1.9.1-1234-1235", *command])
        self.assertNotIn("--no-approve", args)
        self.assertNotIn("--theme", args)

    def test_exec_requires_a_command_before_contacting_docker(self):
        result = self.launch("--exec")
        self.assertEqual(result.returncode, 2)
        self.assertIn("--exec requires a command", result.stderr)
        self.assertFalse(self.log.exists())

    def test_pi_arguments_are_preserved_and_project_config_is_opt_in(self):
        args = self.run_args("-p", "fix tests; do not push", "--model", "openai-codex/test")
        self.assertEqual(args[-5:], ["--no-approve", "-p", "fix tests; do not push",
                                   "--model", "openai-codex/test"])

    def test_bundled_theme_is_loaded_without_mounting_host_settings(self):
        args = self.run_args()
        self.assertEqual(args[args.index("--theme") + 1], "/opt/pi-box/themes/one-dark-tmux.json")
        self.assertEqual(args[args.index("--use-theme") + 1], "one-dark-tmux")
        theme = json.loads((SCRIPT.parent.parent / "pi/box/themes/one-dark-tmux.json").read_text())
        self.assertEqual(theme["name"], "one-dark-tmux")

    def test_terminal_color_capability_is_forwarded(self):
        args = self.run_args(extra_env={"COLORTERM": "truecolor"})
        self.assertIn("COLORTERM=truecolor", args)

    def test_unset_terminal_color_capability_is_not_invented(self):
        args = self.run_args(extra_env={"COLORTERM": ""})
        self.assertFalse(any(value.startswith("COLORTERM=") for value in args))

    def test_explicit_theme_can_override_default(self):
        args = self.run_args("--use-theme", "dark")
        self.assertEqual(args[-2:], ["--use-theme", "dark"])

    def test_subcommands_remain_first_for_pi_dispatch(self):
        for command in ("auth", "mcp", "install", "remove", "uninstall", "update", "list", "config"):
            args = self.run_args(command, "--help")
            self.assertEqual(args[-3:], ["pi-box:1.9.1-1234-1235", command, "--help"])
            self.assertNotIn("--no-approve", args)

    def test_no_host_credentials_or_environment_are_forwarded(self):
        args = self.run_args(extra_env={"OPENAI_API_KEY": "not-a-real-key", "SSH_AUTH_SOCK": "/host/socket"})
        self.assertNotIn("not-a-real-key", " ".join(args))
        self.assertNotIn("OPENAI_API_KEY", " ".join(args))
        self.assertNotIn("SSH_AUTH_SOCK", " ".join(args))

    def test_build_on_first_run(self):
        self.run_args(extra_env={"DOCKER_IMAGE_EXIT": "1"})
        build = next(call for call in self.calls() if call[0] == "build")
        self.assertIn("PI_VERSION=1.9.1", build)
        self.assertIn("USER_UID=1234", build)
        self.assertIn("USER_GID=1235", build)
        self.assertEqual(build[-1], str(SCRIPT.parent.parent / "pi/box"))

    def test_explicit_build_does_not_launch_pi(self):
        result = self.launch("--build")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual([call[0] for call in self.calls()], ["info", "build"])

    def test_build_failure_stops_launch(self):
        result = self.launch(extra_env={"DOCKER_IMAGE_EXIT": "1", "DOCKER_BUILD_EXIT": "7"})
        self.assertEqual(result.returncode, 7)
        self.assertNotIn("run", [call[0] for call in self.calls()])

    def test_run_exit_code_is_preserved(self):
        result = self.launch(extra_env={"DOCKER_RUN_EXIT": "9"})
        self.assertEqual(result.returncode, 9)

    def test_distinct_projects_have_distinct_stable_session_paths(self):
        first = self.run_args()
        second = self.run_args()
        other = self.root / "other"
        other.mkdir()
        third = self.run_args(cwd=other)
        workdir = lambda args: args[args.index("--workdir") + 1]
        self.assertEqual(workdir(first), workdir(second))
        self.assertNotEqual(workdir(first), workdir(third))

    def test_home_and_root_mounts_are_refused(self):
        for path in (self.home, Path("/")):
            result = self.launch(cwd=path)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("project directory", result.stderr)
        self.assertNotIn("run", [call[0] for call in self.calls()])

    def test_ambiguous_mount_path_is_refused(self):
        project = self.root / "project,with-comma"
        project.mkdir()
        result = self.launch(cwd=project)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("unsupported", result.stderr)

    def test_daemon_failure_is_actionable(self):
        result = self.launch(extra_env={"DOCKER_INFO_EXIT": "1"})
        self.assertEqual(result.returncode, 1)
        self.assertIn("cannot reach Docker", result.stderr)

    def test_version_is_validated(self):
        result = self.launch(extra_env={"PI_BOX_VERSION": "../../bad"})
        self.assertEqual(result.returncode, 1)
        self.assertIn("version number", result.stderr)

    def test_launcher_help_does_not_contact_docker(self):
        result = self.launch("--launcher-help")
        self.assertEqual(result.returncode, 0)
        self.assertIn("Usage: pi-box", result.stdout)
        self.assertFalse(self.log.exists())


if __name__ == "__main__":
    unittest.main()
