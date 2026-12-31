# pi autonomy plan

Working checklist distilled from the pi Autonomy Playbook (Claude Code artifact,
research summary for pi v0.85.1, 2026-09-13).

Source artifact (full 23-item playbook, sources, code snippets):
https://claude.ai/code/artifact/019e93b8-3c00-4458-a816-2fc6ffca4779

Decision (2026-09-13): skip the Neovim / tmux quality-of-life items (playbook
items 13 to 22). Only the autonomy items below are in scope.

Config lives in `~/myprojects/dotfiles/pi/agent/` and is symlinked into
`~/.pi/agent/`. Permission system: gotgenes pi-permission-system, fallback
`"*": "ask"`, no yolo.

## Order

- [x] 1. pi-goal and pi-lsp (DONE 2026-09-13; pi-lens rejected after review; pi-goal removed 2026-12-18, see log)
  - `pi install npm:pi-lens` (or `@narumitw/pi-lsp` for LSP only). Hooks
    `tool_result` on write/edit/bash, feeds formatter, lint and LSP diagnostics
    back to the model. Its subprocesses bypass the bash permission gate; review
    once and decide.
  - `pi install npm:@narumitw/pi-goal`. `/goal <objective>` re-prompts from
    `agent_settled` until the model calls `goal_complete` with evidence.
    Defaults: 25 automatic turns, 3 no-progress turns.
  - Add `lens_diagnostics` and `goal_complete` as `allow` in the permission
    config. Keep fallback `ask`.
  - Keep the ending-a-turn section of `APPEND_SYSTEM.md`; the loop no longer
    depends on it.

- [~] 2. Prompt templates directory and global AGENTS.md (handoff.md DONE
  2026-09-13; rest deferred until after step 3, see log)
  - Create `~/myprojects/dotfiles/pi/agent/prompts/`, symlink to
    `~/.pi/agent/prompts`. Templates use `$1` and `$@` substitution.
  - Start with: `issue.md` (fetch with `gh issue view`, do not trust the
    issue's analysis, verify against code, plan, implement, test, run reviewer
    subagent), `review.md` (reviewer subagent on current diff, act on
    findings), `wrapup.md` (changelog, staged paths only, commit message
    proposal), `handoff.md` (fresh-session prompt: files touched, decisions,
    open items).
  - Global `~/.pi/agent/AGENTS.md` for conventions about you, not a repo:
    preferred test runners, commit style, never `git add -A`, no commit
    attribution trailers.

- [ ] 3. Subagent model tiering
  - pi-subagents `docs/models.md` documents per-role models. `scout` and
    `researcher` on a cheap or local tier (local Qwen 14B via Ollama already in
    `models.json`), `reviewer` on gpt-5.5 with high thinking.
  - Add `enabledModels` to `settings.json` so ctrl+p cycles only the two or
    three models actually used.

- [~] 4. Sandbox for bash, then loosen the bash allowlist (extension built
  2026-10-02, trial pending; see log)
  - pi-sandbox rejected after review. Own extension instead:
    `extensions/srt-sandbox/` on upstream `@anthropic-ai/sandbox-runtime`,
    bash tool only, global config only, `enabled: false` until the trial
    passes. Trial with `pi --sandbox` in ~/Work/test1.
  - Split: the sandbox owns what is possible (secrets hidden, writes limited
    to project, /tmp and caches, network allowlist); pi-permission-system owns
    intent (commit, push, history rewrites, `rm -r`, gh writes) and the
    in-process tools, which the sandbox does not cover.
  - After the trial: set `bash."*"` to `allow`, drop the read-only allowlist
    and the execute-anything asks, keep a short ask/deny list. Move the
    secret path denies' bash coverage to the sandbox but keep them in `path`
    for read/grep/find/ls.
  - Still to test live: `git push` / `gh` via `unsandboxedCommands`,
    unix-socket tools (`hunk session`, tmux, docker), npm/uv installs,
    pi-subagents child sessions, and whether `/allow` grants are still
    needed.

- [ ] 5. tmux-backed bash and pi-side-agents (only when running parallel or
  long jobs)
  - `@richardgill/pi-tmux-bash` (replaces bash tool, commands run in a pane)
    or `@romansix/pi-tmux` (lighter: `run` and `peek`). Verify the replacement
    still passes the permission system's bash gate; a tool registered under a
    different name will not.
  - https://github.com/pasky/pi-side-agents: `/agent <task>` spawns a child pi
    in a new tmux window and git worktree with init, branch and merge scripts.
  - Alternative: pi-subagents' worktree option via the gotgenes worktrees
    provider.

## Small items, no dependencies

- [x] `APPEND_SYSTEM.md`: run one simple command per bash call (done
  2026-09-13, plus `for *`/`while *`/`if *` allows so the scaffolding of a
  loop no longer asks; inner commands stay gated). The loop allows were
  reverted to `ask` on 2026-09-19 with the tight-global / per-project-`/allow`
  strategy (see log); the APPEND_SYSTEM.md line stays.
- [ ] Headless runs: `pi -p` denies every `ask` and skips project config while
  `defaultProjectTrust` is `"ask"`. For cron or scripts pass `--approve`, narrow
  with `--tools read,grep,find,ls` for analysis, or run in pi-sandbox for
  writes. Bash tool exports `PI_SESSION_ID` and `PI_SESSION_FILE`; resume with
  `--session-id`.
- [ ] Omarchy theme switcher writes `~/.pi/agent/themes/omarchy-system.json`,
  which is a symlink into the dotfiles repo, so every theme change dirties the
  repo. Gitignore that file or point `themes` at a local directory.
- [ ] Optional: `@gotgenes/pi-permission-model-judge`, a deny-first LLM judge
  that resolves `ask` automatically. Convenience for headless runs, not a
  security control.

## Skip

- oh-my-pi and other forks.
- Swarm and agent-team engines (pi-agent-teams, trimegisto, pi-fabric).
- MCP unless a specific server is unavoidable (then pi-mcp-adapter lazy proxy).
- Todo tools; a TODO.md in the repo is enough.
- Ralph loops (pi-ralph): use rarely, for multi-hour jobs only. Both pi
  authors are sceptical of unattended loops on code they care about.

## Log

- 2026-09-13: plan written.
- 2026-09-13: reviewed pi-lens, @narumitw/pi-goal, @narumitw/pi-lsp before installing.
  - pi-goal 0.54.4: same monorepo and author as the already-trusted pi-plan-mode
    (narumiruna/pi-extensions, 551 stars, 7 open issues, weekly releases, 26
    pi-goal issues all closed). Tarball 868K, no install scripts, no network
    or child_process use. Registers goal_complete, goal_blocked, goal_wait and
    /goal. Defaults: 25 automatic turns, 3 no-progress turns. Coexists with
    plan-mode >= 0.52 (we have ^0.58). INSTALLED. Added the three tools as
    allow in pi-permission-system config.json. Verified offline via scratch
    extension: all three resolve to allow; model lists them as tools.
  - pi-lens 4.1.6: most-downloaded option (89k/month, 406 stars) but heavy:
    30 MB / 1541 files, native deps (@ast-grep/napi), prepare script downloads
    tree-sitter grammars, 257 open issues and ~3000 issue numbers in 6 months
    (top committer is an AI account). By default it auto-installs ~40 external
    tools via npm/pip/go/gem and GitHub-release binaries into ~/.pi-lens/bin,
    runs autoformat + autofix on every write (file writes outside the
    permission gate), enables the opengrep scanner, and a read-guard that
    blocks edits of files the model has not read. Opt-outs exist
    (PI_LENS_DISABLE_LSP_INSTALL=1, PI_LENS_DISABLE_TOOL_INSTALL=1,
    --no-autofix, --no-autoformat, --no-read-guard, --no-opengrep). NOT
    installed pending decision.
  - @narumitw/pi-lsp 0.49.7: same author as pi-goal. 300K, no deps, never
    downloads anything, starts a language server only for an explicit
    lsp_diagnostics / lsp_fix call, lsp_fix writes only with write:true.
    Lighter and safer; loses the automatic feed-back-on-every-edit behaviour.
  - Decision: pi-lsp instead of pi-lens. INSTALLED pi-lsp 0.49.7. Allowed
    lsp_diagnostics and lsp_fix in the permission config. Wrote
    `pi/agent/pi-lsp.json` (symlinked to ~/.pi/agent/pi-lsp.json) using the
    servers already on PATH: ruff, pyright-langserver, typescript-language-server,
    vscode-json-language-server, rust-analyzer, lua-language-server, clangd.
    Custom config replaces the built-in catalog entirely, so add servers there.
    Added a bullet to APPEND_SYSTEM.md "Fixing and validating": call
    lsp_diagnostics on touched files after editing. Verified headlessly:
    ruff, pyright, tsserver and json server each reported the planted error.

- 2026-09-13: test project for step 1 at ~/Work/test1 (inventory package, 4
  planted problems, README only, no AGENTS.md). Scenario script kept OUT of the
  repo and outside ~/Work at ~/notes/pi-test1-TESTING.md so the agent cannot
  read the answers.
- 2026-09-13: first live test surfaced two issues, both fixed.
  (a) Model ran `find ..` looking for AGENTS.md/pyproject in parent dirs.
      APPEND_SYSTEM.md step 5 now says: files inside the project directory
      (README added to the list), do not search parent directories.
  (b) `~/Work/*` in external_directory_read matches contents only, not the
      directory entry, so `find ..` from ~/Work/test1 hit the `*: ask`
      fallback. Added a bare entry (`~/Work`, `~/myprojects`, ...) beside
      every starred one. Verified with real headless tool calls from
      ~/Work/test1: `find ..` allowed, `cat ../../notes/...` denied. Note:
      checkPermission("bash", cmd) only evaluates the command allowlist; the
      directory gate composes at tool-call time, so test it with a real run.
- 2026-09-13: scenario 2 hit an ask on a `for` loop (rule `*`). Verified live
  that loop/if/while bodies are gated per inner command (rm -rf and git push
  --force inside loops were denied by their own rules), so `"for *": "allow"`
  only allows the scaffolding. Proposed adding `for *`, `while *`, `if *`
  allows after `"[ *"`; Claude Code refused to write the allow rule itself, so
  the user adds it by hand. Still to do: APPEND_SYSTEM.md "one simple command
  per bash call" line (plan small item).
- 2026-09-13: user added `for *`, `while *`, `if *` allows. Verified live from
  ~/Work/test1: benign loop/if/while bodies run; rm -rf and git push --force
  inside them are still denied by their own rules; sudo and curl inside them
  still ask. Added APPEND_SYSTEM.md line: one simple command per bash call,
  no set -e preambles, loops, or cd-chains. Small item from the plan done.
- 2026-09-13: scenario 6 (cache cleanup) showed the model asking for
  confirmation before any deletion, per the APPEND_SYSTEM Boundaries line.
  Narrowed that line: confirm only for deletions the toolchain cannot
  regenerate (caches, build outputs, lockfile-restorable dependencies are
  exempt). Worded as a category test, not a list, so it generalises across
  languages. The `rm -r*` deny is
  unchanged, so cache cleanup still routes through `find -delete` or
  per-file `rm`, which ask. Allowing those silently is a by-hand config edit.
- 2026-09-13: step 2, handoff only. Created `pi/agent/prompts/` (symlinked to
  ~/.pi/agent/prompts) with `handoff.md`: `/handoff [focus]` runs git status
  and diff --stat, then prints a brief with Objective, State, Files touched,
  Decisions, Open items, Gotchas. Rewritten same day: the brief is written to
  `handoff-<YYYY-MM-DD>-<slug>.md` in the project root (slug from the focus
  argument or the objective), and the reply is only the path plus a one-line
  resume prompt ("Read <path>, then continue from its Open items"). Added
  `handoff-*.md` to the global gitignore (dotfiles/.gitignore, symlinked to
  ~/.gitignore) so the file never dirties a repo. Verified in a scratch repo
  with `pi -p --approve --tools read,bash,write "/handoff <focus>"`: file
  written with the expected name, absent from git status, reply shape
  correct. Deferred issue.md, review.md, wrapup.md
  until subagent tiering (step 3) settles the reviewer/scout invocation.
  Global AGENTS.md deferred: it would duplicate APPEND_SYSTEM.md; the two
  missing git rules (never `git add -A`, no attribution trailers) are a
  two-line addition to the Boundaries section instead.

- 2026-09-19: permission strategy shift. Wrote `extensions/perm-allow.ts`
  (committed b701ab9): a `/allow` command that saves a permission prompt the
  user just approved as a project-level rule in
  `<cwd>/.pi/extensions/pi-permission-system/config.json`, suggesting an
  editable wildcard pattern and re-adding any overlapped global denies after
  the new allow so they still win (project maps shallow-merge over global,
  last match wins). Durable approvals upstream: gotgenes/pi-packages#799.
  Consequence: the global allowlist stays tight and grants are per-project,
  instead of loosening the global config after pi-sandbox (step 4 premise).
  Accordingly tightened the global config back to `ask` for the broad
  execute-anything rules: `for */while */if *` (reverting the 2026-09-13
  loop allows), `touch/cp/mv/chmod/tee`, `npm run`/`npm install`/`npm ci`,
  `pnpm run`/`pnpm install`/`pnpm i`, `yarn run`, `bun run`, `node`,
  `python`/`python3`, `make`, `cargo run`, `go run`. Read-only, test, lint,
  and build rules unchanged. APPEND_SYSTEM.md's permission section slightly
  overstates what runs silently now (loop scaffolding prompts again); its
  "one simple command per bash call" guidance already discourages loops, so
  left as is.
- 2026-09-19: removed the dangling `~/.pi/agent/personas` symlink; its
  target `pi/agent/personas` was never committed.
- 2026-10-02: step 4 review. carderne/pi-sandbox 0.6.8 NOT installed.
  Good: small (~1100 lines), keeps the tool name `bash` so
  pi-permission-system still gates it, solid process handling. Rejected for:
  (a) it depends on the fork `@carderne/sandbox-runtime` 0.0.72, which
  removes upstream's write protection of `.git/hooks` and `.git/config`
  (commit 9b856ab), so a sandboxed command can plant a hook that runs
  unsandboxed on the next host `git commit`; also `.vscode`, `.idea`,
  `.gitmodules` made writable; (b) the fork is 174 commits behind upstream
  srt (forked 2026-07-13), missing the 2026-09-09 proxy fixes (metadata
  endpoints, IPv4-mapped/NAT64 bypasses, TLS check) and the September Linux
  deny-mount fixes; (c) `.pi/sandbox.json` in the project is read on every
  tool call with no trust check and `.` is writable, so the agent can set
  `enabled: false` (disables the read/write/edit checks at once) or widen
  `allowRead`; (d) only read/write/edit are path-checked (grep/find/ls are
  not) and the read check ignores `denyRead`; (e) after a write prompt it
  re-runs the whole bash command; (f) no per-command exclusions (issue #50),
  so `git push`/`gh` cannot work; open issues #57 (symlinked ~/.pi) and #58
  (node not found) also hit this setup.
- 2026-10-02: same review found a hole in the current setup: in a trusted
  project the agent could use `write` to edit
  `.pi/extensions/pi-permission-system/config.json` and allow itself
  anything (`path."*"` and `write` are allow). Added `.pi/*` and `*/.pi/*`
  as `ask` at the top of `path_write`. `/allow` writes that file with `fs`,
  not the write tool, so it is unaffected. Verified the pattern with the
  plugin's own wildcard matcher.
- 2026-10-02: wrote `extensions/srt-sandbox/` (index.ts, config.json,
  package.json; `npm install` there pulls @anthropic-ai/sandbox-runtime
  0.0.78). Replaces the bash tool's operations with srt-wrapped ones, reusing
  pi's local shell backend for abort/timeout. Global config only; writes
  always denied to pi's extensions dir and settings.json (realpaths) and an
  existing `.pi/`. `unsandboxedCommands` (`git push`, `git fetch`,
  `git pull`, `gh`) run on the host only as a single simple command (no
  shell operators, substitutions or redirects). Fails closed: if srt does not
  start, bash is blocked. `!` commands are not sandboxed. Policy: `denyRead
  ~` with carve-outs mirroring `external_directory_read`, writes to
  project, /tmp and package caches, registry and GitHub domains. srt's Linux
  placeholder mounts for protected names (.bashrc, .vscode, .mcp.json, ...)
  showed up in `git status`; the extension gives sandboxed git a
  `core.excludesFile` (user excludes + those names) through GIT_CONFIG_* env.
  Verified headless with `pi -p --sandbox` in a scratch repo: `~` and
  `~/.config` hidden, `.git/hooks` read-only, project writes work, `git
  status` clean, excludes file removed at session end. Typechecked against
  pi-coding-agent 0.87.1.
- 2026-12-18: retired `extensions/perm-allow.ts` (`/allow`).
  pi-permission-system 52.1.0 saves a rule from the prompt itself (`p`, with
  an editable pattern via `e`) into the global or project `config.local.json`,
  and since 44.x a later scope's rules follow an earlier scope's, so the
  deny re-adding trick `/allow` relied on is no longer needed. No project
  `.pi/extensions/pi-permission-system/config.json` written by `/allow`
  remained under ~/myprojects, ~/code or ~/Work. Same day: srt-sandbox
  enabled (step 4), with node/python/make/task runners moved to `allow`.
- 2026-12-18: removed `@narumitw/pi-goal`, `@narumitw/pi-plan-mode` (and
  `pi-plan-mode.json`) and `pi-context-view` after a usage review of 217
  session logs: no goal tool calls or goal state ever, plan mode enabled twice
  (Sep 13 and 19), `/context` last used Sep 16. Their permission allows and
  the "Goal mode" section of `APPEND_SYSTEM.md` went with them. Step 1's
  pi-goal is therefore undone; pi-lsp stays. Pi Box still bundles
  `pi-context-view` (separate image, `pi/box/package.json`).
- 2026-12-18: re-added `pi-context-view` (0.10.0, same as Pi Box) on the
  owner's request; `/context` is wanted on the host after all. pi-goal and
  pi-plan-mode stay removed.
- 2026-12-22: allowed reads of `/tmp`, `/tmp/*`, `/private/tmp` and
  `/private/tmp/*` (`external_directory_read`) and `mktemp -d /tmp/*` (bash).
  In a review batch, 14 of 21 prompts were agents reading their own
  screenshots under `/private/tmp` (pi passes the resolved path, which a
  `/tmp/*` rule doesn't match) or making scratch dirs with `mktemp -d`. The
  srt sandbox already allows `/tmp` writes and `python3`/`node` are allowed,
  so these prompts protected nothing. Bare `mktemp *` still asks.
- 2026-12-30: allowed a batch of read-only probes after a review of the week's
  prompts (23-30 Dec, about 54 dialogs, none refused): the `tool_search` tool,
  and in bash `bash --version`, `/bin/bash --version`, `sw_vers *`,
  `sysctl -n *`, `plutil -lint *`, `git --exec-path`, `git hash-object *`
  (`-w` still asks), `git worktree prune --dry-run*`, `npm root *`,
  `git config --local --name-only --get*`, `/usr/bin/readlink *` (the
  absolute spelling missed `readlink *`), `aven *` and a bare `mktemp -d`.
  Left on `ask`: `for` loops, `rm`, inline `bash -c`/`zsh -c` code, repo
  scripts and `env`-prefixed commands. Not changed: the `path_write` deny on
  `~/.pi/agent/sessions/*`, which blocked 13 scout report writes that week.
- 2026-12-30: corrected four rules from the batch above after two independent
  verifications. `git worktree prune --dry-run*` also matched
  `git worktree prune --dry-run --no-dry-run`, which really prunes; replaced
  with three exact rules (`--dry-run`, `--dry-run --verbose`, `--dry-run -v`).
  Bare `mktemp -d` removed: with no template macOS `mktemp` ignores `TMPDIR`
  and uses `/var/folders/...`, which the sandbox does not let it write, so
  the command only failed; `APPEND_SYSTEM.md` again recommends just
  `mktemp -d /tmp/<name>.XXXX`. `aven *` also allowed `delete`,
  `bulk-update`, `update`, `import`, `config`, `sync`, `server` and more;
  replaced with per-subcommand rules for `search`, `list`, `show`, `context`,
  `prime`, `note-show`, `add`, `note`, `edit` and `text`. Everything else,
  including a global option before the subcommand (`aven --workspace w ...`),
  falls back to ask. `sysctl -n *` removed: it matched write forms
  (`sysctl -n name=value`, `sysctl -n -f file`) and `sysctl` fails inside the
  sandbox anyway. Known limit, not fixed here: rules match the command text
  as typed, so a quoted flag bypasses flag-based rules.
  `git hash-object "-w" f` is allowed and writes one unreferenced blob;
  `rm "-rf" x` asks instead of being denied.
- 2026-12-30: pi-visual now registers six tools instead of one. `edit_ui`,
  `read_ui`, `list_ui` and `feedback_ui` are allowed like `render_ui`: they
  only read or write pages inside the visuals directory. `delete_ui` asks: it
  moves a page to a trash folder kept 30 days, but the user should see a
  delete. `render_ui`/`edit_ui` can read files from disk (`file`, `files`)
  outside the `read` tool, so the extension itself refuses the credential
  paths the `path` rules deny (`refuseSecretPath` in `pi-visual/core.ts`);
  keep the two lists in step. The page server now runs as a detached process
  that outlives the session (stop it with `/visuals stop`); it binds
  127.0.0.1 only, answers only for localhost and the `PI_VISUAL_URL` host, and
  serves each page sandboxed.
- 2026-12-30: pi-visual's credential filter no longer keeps its own copy of
  the deny list. `refuseSecretPath` reads the `path` rules from
  `pi-permission-system/config.json` and `config.local.json` (last matching
  rule wins, as in the permission system), so `prod.env` and
  `app.env.production` are refused like `.env`, and a new deny rule there
  applies to `file`/`files` with no change here. A short built-in list stays
  as a floor for when the config is missing. `delete_ui` now needs the exact
  page id (words from a title are refused), and `/visuals restore` brings a
  deleted page back; the tool still asks. The detached page server is started
  with only `PI_VISUAL_*` and `PATH` in its environment and no longer exits
  after 72 idle hours unless `PI_VISUAL_IDLE_HOURS` is set.
