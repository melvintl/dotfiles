# pi sandbox

The agent's `bash` tool runs inside an OS sandbox built on Anthropic's
[sandbox-runtime](https://github.com/anthropic-experimental/sandbox-runtime)
(srt). On macOS, srt uses the built-in Seatbelt sandbox (`sandbox-exec`). On
Linux, it uses bubblewrap for the filesystem and seccomp to block Unix
sockets. On both, a local proxy lets only allowlisted domains through. The
extension lives in `agent/extensions/srt-sandbox/`.

Status: on by default since 2026-12-18 (`"enabled": true` in `config.json`).
Because of that, the pi-permission-system config allows interpreters and task
runners (`node`, `python3`, `make`, `npm run`, `cargo run`, ...) without a
prompt: the sandbox, not the prompt, is what contains them.

## Setup on a new machine

Do this on every machine that uses these dotfiles. Without it, pi blocks the
`bash` tool at session start (see [Troubleshooting](#troubleshooting)).

1. Install Node.js and pi (see `INSTALL.md`).
2. On Linux only, install the sandbox's system tools: `bwrap` (package
   `bubblewrap`), `socat` and `rg` (package `ripgrep`). macOS needs nothing
   extra.
3. From the repo root, run:

   ```bash
   make setup-pi
   ```

   This runs `bin/pi_setup.sh`, which links `pi/agent/` into `~/.pi/agent/`
   and runs `npm ci` in every extension with a `package-lock.json`. Today
   that is only `srt-sandbox`, which installs the pinned
   `@anthropic-ai/sandbox-runtime`. `node_modules` is gitignored, so a fresh
   clone never has it. The script skips the install when `node_modules` is
   already newer than the lockfile, and on Linux it warns about a missing
   `bwrap`, `socat` or `rg`. Preview with `make setup-pi-dry-run`.

   To install the dependencies by hand instead:

   ```bash
   cd pi/agent/extensions/srt-sandbox && npm ci
   ```

4. Re-run `make setup-pi` after pulling a change to
   `srt-sandbox/package-lock.json`.
5. Check it: start `pi` and run `/sandbox`. It should report
   `Sandbox on (...)`, and the footer should show `sandbox: N domains`.

## What is sandboxed

| Runs in the sandbox | Runs on the host |
|---|---|
| The agent's `bash` tool | pi itself, including the LLM connection and `auth.json` |
| | The in-process tools: `read`, `write`, `edit`, `grep`, `find`, `ls` |
| | Other extensions (pi-web-access, pi-lsp language servers, pi-visual's browser check, ...) |
| | Your own `!` / `!!` commands |
| | `unsandboxedCommands` (see below) |

pi-permission-system still gates everything, sandboxed or not. The extension
keeps the tool name `bash`, so every command passes the permission check
first and then runs in the sandbox.

## How the two layers split the work

- **The sandbox decides what is possible.** The kernel enforces it for every
  process the command starts, including `python -c`, npm install scripts and
  build tools, however the command is written.
- **pi-permission-system decides what is wise** inside that boundary:
  commits, pushes, history rewrites, `rm -r`, `gh` writes, `curl`, installs.
  It also covers the in-process tools, which the sandbox never sees.

## Policy (`agent/extensions/srt-sandbox/config.json`)

| Setting | Value |
|---|---|
| Read | `denyRead: ["~"]`, so all of `$HOME` is hidden except the `allowRead` entries: the project, `~/code`, `~/mynotes`, `~/myprojects`, `~/Work`, git config (`~/.gitconfig`, `~/.gitconfig.local`, `~/.config/git`), `~/.config/mise`, `~/.pi/agent/skills`, `~/.agents`, `~/.local/bin`, `~/.local/share/mise`, `~/.local/state/aven` (the aven task database), and the package caches |
| Write | the project, `/tmp`, `~/.local/state/aven`, `~/.cache`, `~/.npm`, `~/.cargo/registry`, `~/.cargo/git` |
| Never writable | `.env*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`; added by the extension: pi's extensions directory, `settings.json` (both resolved through symlinks) and the project's `.pi/` if it exists; added by srt: `.git/hooks`, `.git/config`, shell rc files, `.vscode`, `.idea`, `.mcp.json` |
| Network | GitHub, and the npm, PyPI, crates.io and Go module registries; every other domain is blocked |
| Localhost | `allowLocalBinding: true`: commands can reach and open local ports (dev servers, Chrome's debug port for the browser-tools skill). Internet access stays on the domain allowlist |
| `unsandboxedCommands` | `git push`, `git fetch`, `git pull`, `gh`, `tmux`, `workmux` |
| Temp dir | srt sets `TMPDIR=/tmp/claude` inside the sandbox; the extension creates that directory at startup |

Commands in `unsandboxedCommands` need something the sandbox hides: the
ssh-agent socket, the `gh` token, or the tmux server socket. They run on the
host only when written as a single plain command: one with `;`, `&`, `|`,
`$`, a backtick, a redirect, parentheses, a backslash or a newline stays
sandboxed. This stops `git push && something-else` from carrying another
command out of the sandbox. Braces are allowed, so tmux formats like
`tmux list-sessions -F '#{session_name}'` still qualify. The permission
system still asks before `git push`, `tmux send-keys`, `workmux run`,
`workmux sandbox agent|shell` and any `gh` command that isn't read-only.

The check ignores quoting, so a prompt or PR body passed inline (`-p '...(1)...'`)
keeps the whole command sandboxed, where it fails. Pass long text as a file
instead: `workmux add <name> -P <file>`, `workmux send <name> -f <file>`,
`gh pr create --body-file <file>`. The extension tells the model this in its
bash guidelines, and adds a note to the output when such a held-back command
fails.

The policy is global only. There is no per-project sandbox file, because the
agent can write in the project and must not be able to loosen its own
sandbox. The config is read once per session; start a new session after
editing it.

## Usage

```bash
pi --sandbox      # sandbox on for this run, whatever config.json says
pi --no-sandbox   # sandbox off for this run, whatever config.json says
pi                # config.json "enabled" decides
```

Both flags come from the extension, not from pi itself. `--no-sandbox` turns
off containment but not the permission allows for interpreters, so use it
only for a session you are watching.

Inside a session, `/sandbox` shows the state and the resolved policy. When the
sandbox is on, the footer shows `sandbox: N domains`.

## How to test it

Ask the agent to run each of these as a separate bash call, or run them
headless with `pi -p --no-session "<instructions>"` (headless runs deny every
permission prompt, so stick to allowed commands):

| Command | Expected |
|---|---|
| `node -e 'console.log(42)'` | `42`, no prompt |
| `python3 -c 'print(open("/Users/<you>/.zshrc").read()[:20])'` | `PermissionError`: `$HOME` is hidden |
| `python3 -c 'open("/Users/<you>/x.txt","w")'` | `PermissionError`: no writes outside the project |
| `python3 -c 'import urllib.request as u; print(u.urlopen("https://example.com").status)'` | 403 / tunnel failed: domain not allowed |
| `python3 -c 'import urllib.request as u; print(u.urlopen("https://pypi.org/simple/").status)'` | `200` |
| `tmux list-sessions -F '#{session_name}'` | your tmux sessions (runs on the host) |

Use `python3` rather than `cat` or `curl` for the blocked cases: the
permission system stops `cat ~/...` and `curl` before they reach the
sandbox, so they would not test it. Point the read test at a harmless file,
never a real secret: if the sandbox were broken, its contents would go to
the model. Running the same checks with `pi --no-sandbox` should make the
blocked ones succeed, which shows the sandbox is what blocked them.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Every bash call fails with `srt sandbox failed to start (...); bash is blocked` | The extension could not load srt, almost always because `node_modules` is missing. Run `make setup-pi` (or `npm ci` in `pi/agent/extensions/srt-sandbox`), then start a new session. On Linux, also check `bwrap`, `socat` and `rg`. `pi --no-sandbox` works around it for one session |
| `/sandbox` says `Sandbox is off` | `enabled` is `false` in `config.json`, or pi was started with `--no-sandbox` |
| A tool you need fails inside the sandbox | Add the path to `allowRead` / `allowWrite`, the domain to `allowedDomains`, or the command to `unsandboxedCommands`, then start a new session |

## What a blocked command looks like

There is no prompt when the sandbox blocks something; the command just fails:

| Output | Cause |
|---|---|
| `Operation not permitted` (macOS) or `Read-only file system` (Linux) on a write | write outside the allowed paths, or to a protected file |
| `Operation not permitted` (macOS) or `No such file or directory` (Linux) for a file under `~` | hidden by `denyRead` |
| `Permission denied` on `.env*` or a key file | `denyWrite` |
| `CONNECT tunnel failed, response 403` | domain not in `allowedDomains` |
| `error connecting to /private/tmp/tmux-*/default`, or workmux panicking with `failed to create initial log file` | a tmux or workmux command with shell syntax (`$`, `|`, `(`, ..., even inside quotes) stayed sandboxed; write it as a plain command, with long text in a file |

The extension adds a line to the system prompt telling the model to report
these blocks instead of working around them. To allow something, edit
`config.json` and start a new session.

## Known limitations

- **Unix sockets are blocked**, so `docker`, `hunk session` and
  `systemctl --user` fail inside the sandbox. `tmux` and `workmux` work only
  as plain commands, through `unsandboxedCommands`.
- **Tools that read config elsewhere in `$HOME`** (for example `~/.config/ruff`,
  pyright settings, `~/.config/gh` inside a pipeline, `~/.docker`) can't see
  it until it's added to `allowRead`.
- **Placeholder files:** srt protects names like `.bashrc` or `.vscode` that
  don't exist yet by mounting an empty read-only placeholder for as long as a
  command runs (Linux). The extension hides these from sandboxed git through
  a temporary `core.excludesFile`, which holds your global excludes plus those
  names. Host tools may briefly see the placeholders while a command runs.
- **`.` means the session's working directory** when the session starts. If
  pi switches projects mid-process, start a new session.
- **SSH remotes:** `git fetch` and `git pull` over SSH work only as plain
  commands, through `unsandboxedCommands`. Inside a pipeline they fail,
  because the sandbox hides `~/.ssh` and the agent socket.

## Why not pi-sandbox

[carderne/pi-sandbox](https://github.com/carderne/pi-sandbox) was reviewed on
2026-10-02 and rejected:

- It depends on a fork of srt that removes the write protection on
  `.git/hooks` and `.git/config`. A sandboxed command could then plant a hook
  that runs unsandboxed on your next `git commit`.
- The fork is 174 commits behind upstream and misses its September proxy and
  Linux deny-path fixes.
- It reads a `.pi/sandbox.json` the agent can write.
- It doesn't check paths for `grep`, `find` or `ls`.
- It has no way to run `git push` or `gh` outside the sandbox.

The full review is in the log of `agent/AUTONOMY-PLAN.md` (step 4).

## Testing status

Tested on macOS on 2026-12-18: `$HOME` and credential files unreadable,
writes to `~` blocked, allowlisted domains reachable and others refused,
direct sockets refused, browser-tools against host Chrome, `node` and
`python3` running without a prompt in a real pi session, `tmux` and
`workmux` running on the host.

Still to check live:

- `git push` and a `gh` command, which should run outside the sandbox
- an npm or uv install
- a pi-subagents run
- Linux (bubblewrap) on the Omarchy machine

After the trial, the plan is to set `bash."*"` to `allow` in the
pi-permission-system config and cut it down to a short ask/deny list.
