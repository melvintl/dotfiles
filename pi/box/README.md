# Pi Box

Run the entire Pi process in Docker, without a command-approval extension.
Host Pi is unchanged. Docker must already be installed and running.

## Setup

From the dotfiles repository root:

```sh
make setup-pi        # link host Pi config and the pi-box launcher
pi-box --build
```

To install only the launcher without applying host Pi config:

```sh
mkdir -p ~/.local/bin
ln -s "$PWD/bin/pi-box.sh" ~/.local/bin/pi-box
pi-box --build
```

Do not replace an existing `~/.local/bin/pi-box` without inspecting it first.
The launcher works through the symlink; `~/.local/bin` must be on `PATH`.
Alternatively, use `bash /absolute/path/to/dotfiles/bin/pi-box.sh`.
The first launch builds the image automatically if needed.

## First login (once)

From a project directory:

```sh
pi-box auth login openai-codex --no-browser
pi-box
```

Follow the printed login instructions in your host browser. Use `/model` in
Pi to select your model. Other providers can be selected with
`pi-box auth login <provider>`. API keys can be entered using
`pi-box auth login <provider> --api-key` without putting them in shell history.
No host credentials are copied or environment API keys forwarded.

### Git identity (once)

Host Git configuration is not inherited. Before making commits, run these
commands inside Pi (the `!` prefix runs a shell command), using your chosen
name and email:

```text
!git config --global user.name "Your Name"
!git config --global user.email "you@example.com"
!git var GIT_AUTHOR_IDENT
```

This identity persists in the Pi Box home volume across projects and container
restarts. Repository-local Git configuration can override it. Host Git
credentials and signing keys are not imported by these commands.

## Everyday use

```sh
cd ~/myprojects/my-app
pi-box
```

Or run a task unattended:

```sh
pi-box -p "Run the project's checks, fix failures, rerun checks, and summarize the diff. Do not commit or push."
```

Resume this project's latest session:

```sh
pi-box --continue
```

All normal Pi arguments pass through. `pi-box --launcher-help` shows launcher
help; `pi-box --help` shows Pi help. Project-local settings/extensions are
ignored by default (`--no-approve`); explicitly pass `--approve` only when you
want to load them. Host settings, extensions, and MCP servers are not loaded.
Host directory skills are automatically mounted read-only (see below).
Image-managed extensions are listed below. Additional personal
packages can still be installed inside Pi Box, avoiding the permission
extension if you want prompt-free execution. Project context files such as
`AGENTS.md` still load.

Inside Pi, `!pwd` reports `/workspace/<project-id>` for standalone checkouts,
or the original host path for linked worktrees. Writes there immediately
change your host project. Different project paths have different session
working directories. Exit Pi normally to stop and remove the container.

## Headless Chromium, Playwright, and CLI commands

The image includes **Playwright 1.66.0** (`@playwright/test`, its CLI and matching
Chromium/headless-shell revisions), Linux browser libraries, and fonts. They
are installed at build time under `/opt/pi-box`, not in the host or persistent
home. A fresh home needs no browser download. After updating this checkout:

```sh
pi-box --build
pi-box --exec playwright --version
pi-box --exec chromium --version
```

`--exec COMMAND...` runs a command in the same project mount, UID/GID and
container restrictions without starting Pi, migrating Pi settings, or needing
provider login. Arguments are literal; no shell is inserted. For pipelines or
shell expansion, explicitly choose a shell. Normal `pi-box` sessions also have
`playwright` and `chromium` on PATH (for example, `!playwright --version`).
No host shell environment or credentials are imported by `--exec`.

### Project tests

Use the project's own Playwright dependency and configuration. For a new project,
install `@playwright/test@1.66.0` as a dev dependency **inside the container**;
for an existing project, install from its lockfile instead of changing its
chosen version just to match this image:

```sh
pi-box --exec npm ci
pi-box --exec npx --no-install playwright test --workers=2
```

Enable Chromium's browser sandbox in `playwright.config.ts` (merge into an
existing configuration rather than replacing it):

```ts
import { defineConfig } from '@playwright/test';

export default defineConfig({
  use: {
    browserName: 'chromium',
    launchOptions: { chromiumSandbox: true },
  },
});
```

Playwright itself defaults `chromiumSandbox` to false. Pi Box does **not** patch
that library default or silently retry without a sandbox. The plain Playwright
screenshot CLI also uses its upstream default; reserve it for trusted local
apps. Use sandbox-enabled project tests, or the `chromium` command (which adds
no sandbox-bypass flags), for sandboxed browsing. For programmatic use, pass
`chromiumSandbox: true` to `chromium.launch()`.

`PLAYWRIGHT_BROWSERS_PATH=/opt/pi-box/browsers` selects the image's pinned
browsers. Browser versions must match the project's Playwright version. If
they differ, update `browser/package.json` and its lockfile and rebuild, or
install that project's browsers into its container-home cache and set the
same path for both installation and execution:

```sh
pi-box --exec bash -c 'PLAYWRIGHT_BROWSERS_PATH="$HOME/.cache/ms-playwright" npx --no-install playwright install chromium'
pi-box --exec bash -c 'PLAYWRIGHT_BROWSERS_PATH="$HOME/.cache/ms-playwright" npx --no-install playwright test --workers=2'
```

Do not run `playwright install --with-deps` at runtime: the image is read-only
and runs non-root. Add system dependencies to the Dockerfile and rebuild.
Firefox and WebKit are not included. Native host `node_modules` may be
incompatible with Debian; installation through the writable project mount can
replace those files, so use a separate checkout when preserving host-built
artifacts matters.

### App servers and artifacts

Start the app and browser in the same container, preferably using Playwright's
`webServer` configuration. A server from a separate `pi-box --exec` invocation
has a different container localhost; it is not shared automatically. Automated
tests need no published ports or host browser connection. Save screenshots,
traces and HTML reports under the project if you want them on the host.
Headed mode, codegen UI, host-browser control, and opening a live report from
the host are not configured by this feature.

A direct Chromium CLI example, run from the host in the project directory:

```sh
pi-box --exec chromium --headless --no-first-run --user-data-dir=/tmp/chromium-profile --dump-dom 'data:text/html,<h1>Pi Box</h1>'
```

### Browser containment and portability

The launcher provides a **private 1 GiB `/dev/shm`**, not `--ipc=host`, and an
executable, ephemeral 2 GiB `/tmp` with `nosuid,nodev`. Executable scratch is
needed by test fixtures and build tools; it adds no host mounts. Processes
remain non-root with all container capabilities dropped, `no-new-privileges`,
a read-only image and the existing PID limit.

`seccomp/chromium.json` is a vendored default-deny Moby profile with allowances
for `clone`, `setns`, `unshare`, and `chroot`. Chromium creates its own user/PID/
network namespaces and chroots inside its owned user namespace. The `chroot`
allowance avoids adding `CAP_SYS_CHROOT` to the container. These syscall
allowances apply to all processes in Pi Box, not just the browser; kernel
permission checks still apply. This is an explicit policy change from Docker's
stock profile, not `seccomp=unconfined`, `--privileged`, or `CAP_SYS_ADMIN`.

The host must support Docker seccomp and unprivileged user namespaces; host
AppArmor/user-namespace restrictions can still prevent sandboxed Chromium.
Do not disable the browser sandbox or broaden privileges automatically when
it fails. The image uses platform-specific upstream Chromium downloads, not a
path into this machine's Chrome installation. Runtime validation was performed
on Linux x86-64; other architectures/host policies need their own smoke check.

The seccomp baseline is from
[Moby profiles commit 9ee3204](https://github.com/moby/profiles/blob/9ee3204f0d0cfa19ca2c6a7b0fcf5a2b353954ae/seccomp/default.json),
with only the first syscall rule added; its Apache-2.0 license is retained in
`seccomp/LICENSE`. The namespace approach follows
[Playwright's Docker guidance](https://playwright.dev/docs/docker). Keep this
profile reviewed and updated alongside the image. The base image and Debian
repositories are not digest/snapshot pinned, so OS updates can change on a
clean rebuild even though the npm lock and browser revisions are pinned.

## Host skills (automatic)

Every launch mounts directory skills from `~/.pi/agent/skills/` and
`~/.agents/skills/` read-only. No flags, copying, or image rebuild are needed:

```sh
pi-box
```

Each immediate child directory containing `SKILL.md` is mounted separately,
including its scripts, references, and assets. Discovery symlinks are resolved
on the host, so the links installed by `agent-skills` work without mounting
that whole repository or your home. Duplicate links to the same directory
produce one mount. Missing directories, broken links, and non-skill entries
are skipped. Standalone Markdown files and nested skill collections are not
included; expose each skill as an immediate directory or symlink instead.
`PI_CODING_AGENT_DIR` (or the legacy `PI_AGENT_DIR`) changes the host Pi skill
root to `<agent-dir>/skills`; it does not forward host settings or credentials.
Skills supplied by bundled packages continue to load from the image.

Skills load explicitly through Pi's `--skill` option, without granting project
trust or changing persistent settings. Host edits to existing skill files are
visible immediately; use `/reload` to refresh instructions and discovery.
Restart Pi Box after adding, removing, or retargeting a skill directory.

Only the mounted directory is exposed. Symlinks and references outside it may
not resolve inside Docker, and absolute host paths in instructions are not
rewritten. A skill needing host browser control, workmux/tmux, Hunk, desktop
services, or Screenshot Inbox still needs a container-compatible integration;
mounting instructions does not install those tools or grant host access.
CLI skill paths apply to the main Pi process, not automatically to independently
launched child Pi processes.

Read-only protects these mount paths from container writes; it does not make
skill instructions harmless. Every file in each skill directory is readable
inside Pi Box. If its source also lies in the writable project mount, that
other path remains writable. Host skills are intentionally live, trusted
inputs, not a reproducible part of the image.

## Workmux / linked worktrees

Run the same command from the worktree root; no image rebuild is needed:

```sh
pi-box -- "$(cat .workmux/PROMPT-test1.md)"
```

The launcher automatically mounts the current worktree and its shared Git
metadata at their original paths, keeping `.git` pointers and backlinks valid.
It does not mount the main checkout's files or sibling worktree files, and
never rewrites `.git` files. Normal `git status`, `diff`, and `add` work;
`commit` also works after configuring a Git identity (see above). Host workmux
can see commits made in the container.

**Shared Git metadata is writable:** objects, refs, config, hooks, and worktree
administration are repository-wide, not isolated per worktree. Pi can affect
other branches through Git even though their checkout files are not mounted.
The launcher prints the shared metadata path as a reminder. Use a standalone
clone instead if you need independent Git history/configuration.

## Theme and colors

Pi Box bundles a snapshot of your dotfiles' `one-dark-tmux` theme in
`themes/one-dark-tmux.json` and selects it on launch. It preserves `TERM` and
`COLORTERM` so truecolor works through tmux/Docker. No host configuration mount
is needed. To use a different theme for one run: `pi-box --use-theme dark`.
The launch default takes precedence over the theme saved by `/settings`.
After updating the bundled theme or an older image, run `pi-box --build` and
restart Pi Box. This preserves saved login/settings and sessions.

## Reproducible extensions

The Dockerfile installs the exact dependencies declared in `package.json`
using `package-lock.json`:

- `pi-web-access` 0.48.0
- `pi-subagents` 0.90.0
- `pi-context-view` 0.10.0 (`/context`)
- Your custom `/clear`, versioned here in `extensions/clear.ts`

These resources live under `/opt/pi-box`, outside the persistent home. A new
container **or an empty home volume** gets them without a runtime download.
The entrypoint registers the image package paths in settings and links
`clear.ts` into discovery. Existing npm declarations are migrated, preserving
resource filters and unrelated settings/packages. An old `clear.ts` copy and
changed settings are backed up under `~/.pi/agent/pi-box-backups/`; credentials
and sessions are never copied or changed by this initialization. Old npm cache
copies can remain in the volume but are no longer the active package sources.

Change the dependency manifest/lockfile or the custom extension source, then
run `pi-box --build` to update the baseline. Manually removing a baseline
package is not durable: the entrypoint registers it again on the next start.
Use `pi config` resource filters to disable its resources, or remove it from
the manifest and its settings declaration, then rebuild. Extra packages
installed with `pi-box install ...` are personal volume state, not part of the
reproducible image.

## What persists

- Your project files through the current-directory bind mount. Linked
  worktrees additionally mount their repository's shared Git metadata.
- Login, Pi settings, sessions, extra personal packages, and home-directory
  caches in the Docker volume `pi-box-home-<host-uid>`. This volume is shared
  across Pi Box projects for the same user. Processes in any of those projects
  can read that saved state.
- The image, pinned to Pi **1.9.1**, with Node 24, npm, Python 3, Git, ripgrep,
  make, a C++ compiler, pinned Playwright/Chromium and their Linux dependencies,
  the bundled theme, and the extensions above. Other host toolchains are not
  inherited.

The launcher runs with your host UID/GID, drops Linux capabilities, disables
privilege escalation, and makes the image filesystem read-only. Only the
project, any linked-worktree shared Git metadata, container home, and ephemeral
`/tmp` are writable. Add system tools to
`Dockerfile` and rebuild with `pi-box --build`; install user-level tools under
the container home. To deliberately change the Pi version, set
`PI_BOX_VERSION=<version>` on both the build and subsequent launches.

## Development checks

From the dotfiles repository root, run `make check`. Focused Pi Box checks:

```sh
python3 -B -m unittest discover -s tests -p 'test_pi_box*.py'
```

## Boundaries and limitations

This is containment, not a guarantee that generated actions are safe:

- Pi can change or delete **anything inside the mounted project**, including
  `.git`, `.env`, and other secrets already there. Use a clean clone/worktree
  backup and review diffs; don't launch from a sensitive umbrella directory.
- There is normal outbound network access, including potentially reachable
  local-network services. No network allowlist is implemented.
- Provider credentials saved inside Pi Box are accessible to code running
  there. Use a separate/scoped credential where possible. Credential-backed
  remote actions are not blocked by a permission policy.
- Host home as a whole, SSH agent/keys, host Pi settings/credentials, and Docker
  socket are not mounted. Individual host skill directories are mounted read-only.
  There is no host-network mode or published port. Container-local headless
  Chromium works as described above; host browser/desktop integrations, local
  OAuth callback servers, and host-visible dev-server previews need separate
  setup. Prefer device-code/manual browser login.
- Launch from the worktree root. External metadata for submodules or
  `--separate-git-dir` checkouts is not mounted implicitly. Git metadata
  pointers using host symlink aliases are refused; use canonical Git paths.
  Symlinks pointing outside the mounted paths generally do not resolve to the
  host target.
- Existing host `node_modules` or other native build artifacts may not work in
  Debian; regenerate them inside the container when appropriate.
- This launcher targets Linux with GNU coreutils. Docker access itself is
  powerful; the boundary depends on Docker and the host kernel.

Do not mount additional host folders or sockets just to silence an error.
Review the access needed first. Do not delete the home volume casually: it
contains your saved login and sessions.
