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
want to load them. Host settings, extensions, skills, and MCP servers are not
loaded. Image-managed extensions are listed below. Additional personal
packages can still be installed inside Pi Box, avoiding the permission
extension if you want prompt-free execution. Project context files such as
`AGENTS.md` still load.

Inside Pi, `!pwd` reports `/workspace/<project-id>` for standalone checkouts,
or the original host path for linked worktrees. Writes there immediately
change your host project. Different project paths have different session
working directories. Exit Pi normally to stop and remove the container.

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
  make, a C++ compiler, the bundled theme, and the extensions above. Other host
  toolchains are not inherited.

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
- Host home, SSH agent/keys, host Pi state, and Docker socket are not mounted.
  There is no host-network mode or published port. Browser automation,
  desktop integrations, local OAuth callback servers, and dev-server preview
  need separate setup; prefer device-code/manual browser login.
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
