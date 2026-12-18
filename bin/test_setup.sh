#!/usr/bin/env bash
# Integration tests for `make setup` / `make setup-dry-run` (bin/quick_setup.sh).
#
# Each scenario runs the real Make target against a throwaway HOME and asserts
# on the resulting filesystem. Nothing outside the temp directory is written:
#   - HOME, BACKUP_DIR and AGENT_SKILLS_DIR all point into the temp directory
#   - setup runs under `env -i` with a PATH holding only the tools it needs,
#     so the result does not depend on what this machine has installed
#   - `git` is a stub that fakes clones (no network); `zsh` and `voxtype` are
#     stubs so the conditional links are always exercised
#
# Set KEEP_TMP=1 to keep the temp directory for inspection after a failure.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

TMP_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-setup-test.XXXXXX")"
cleanup() {
  if [[ "${KEEP_TMP:-0}" == "1" ]]; then
    printf 'kept temp directory: %s\n' "$TMP_ROOT"
  else
    rm -rf "$TMP_ROOT"
  fi
}
trap cleanup EXIT

TOOLS="$TMP_ROOT/tools"
NO_AGENT_SKILLS="$TMP_ROOT/no-agent-skills"

failures=0
checks=0
SCENARIO="init"
HOME_DIR=""
GIT_LOG=""
RUN_OUTPUT=""
RUN_STATUS=0

# Symlinks setup must create: target ($HOME-relative)|source (repo-relative).
# Kept independent of the MANIFEST in quick_setup.sh on purpose; a link added
# there without an entry here fails the "symlinks under HOME" assertion.
EXPECTED_LINKS=(
  '.bashrc|.bashrc'
  '.gitconfig|.gitconfig'
  '.gitignore|.gitignore'
  '.tmux.conf|.tmux.conf'
  '.zshrc|.zshrc'
  '.config/nvim|nvim'
  '.config/kanata|.config/kanata'
  '.config/omarchy/themes/one-dark|.config/omarchy/themes/one-dark'
  '.config/lazygit/config.yml|.config/lazygit/config.yml'
  '.config/hunk/config.toml|.config/hunk/config.toml'
  '.config/workmux/config.yaml|.config/workmux/config.yaml'
  '.config/glow/glow.yml|.config/glow/glow.yml'
  '.config/leaf/config.toml|.config/leaf/config.toml'
  '.config/leaf/one-dark.toml|.config/leaf/one-dark.toml'
  '.config/ripgrep/config|.config/ripgrep/config'
  '.config/yazi/yazi.toml|.config/yazi/yazi.toml'
  '.config/yazi/theme.toml|.config/yazi/theme.toml'
  '.config/yazi/package.toml|.config/yazi/package.toml'
  '.config/voxtype/config.toml|.config/voxtype/config.toml'
)

# Independent copies setup must create: target ($HOME-relative)|source.
EXPECTED_COPIES=(
  '.config/yamllint/config|.config/yamllint/config'
  '.config/pgcli/config|.config/pgcli/config'
)

# Directories the stubbed `git clone` must have been asked to create.
EXPECTED_CLONES=(
  '.oh-my-zsh'
  '.oh-my-zsh/custom/plugins/zsh-autosuggestions'
  '.oh-my-zsh/custom/plugins/zsh-syntax-highlighting'
  '.config/base16-shell'
  '.tmux/plugins/extrakto'
  '.tmux/plugins/tmux-floax'
)

# --- reporting ---------------------------------------------------------------

# fail <message> [detail]: record a failure; detail is printed indented.
fail() {
  failures=$((failures + 1))
  printf 'FAIL [%s]: %s\n' "$SCENARIO" "$1"
  if [[ -n "${2:-}" ]]; then
    printf '%s\n' "$2" | sed 's/^/    /'
  fi
}

pass() { checks=$((checks + 1)); }

# --- assertions (never return non-zero; they record failures instead) --------

assert_symlink() {
  local path="$1" expected="$2"
  if [[ ! -L "$path" ]]; then
    fail "expected symlink $path -> $expected" "found: $(describe "$path")"
  elif [[ "$(readlink "$path")" != "$expected" ]]; then
    fail "symlink $path points to the wrong place" \
      "expected: $expected
actual:   $(readlink "$path")"
  else
    pass
  fi
}

assert_regular_file() {
  local path="$1"
  if [[ -f "$path" && ! -L "$path" ]]; then
    pass
  else
    fail "expected a regular file at $path" "found: $(describe "$path")"
  fi
}

assert_missing() {
  local path="$1" why="$2"
  if [[ -e "$path" || -L "$path" ]]; then
    fail "$path should not exist ($why)" "found: $(describe "$path")"
  else
    pass
  fi
}

assert_same_content() {
  local expected_file="$1" actual_file="$2"
  if [[ ! -f "$actual_file" ]]; then
    fail "expected $actual_file with the content of $expected_file" "found: $(describe "$actual_file")"
  elif cmp -s "$expected_file" "$actual_file"; then
    pass
  else
    fail "$actual_file does not match $expected_file" \
      "$(diff "$expected_file" "$actual_file" || true)"
  fi
}

# assert_file_bytes <path> <expected>: byte-for-byte, trailing newlines
# included, so pass the exact content (e.g. $'text\n').
assert_file_bytes() {
  local path="$1" expected="$2"
  if [[ ! -f "$path" ]]; then
    fail "expected file $path" "found: $(describe "$path")"
  elif printf '%s' "$expected" | cmp -s - "$path"; then
    pass
  else
    fail "unexpected bytes in $path" \
      "expected:
$(printf '%s' "$expected" | od -c)
actual:
$(od -c <"$path")"
  fi
}

# assert_text_eq <what> <expected> <actual>: on mismatch, show a diff
# (lines starting '<' are expected only, '>' are actual only).
assert_text_eq() {
  local what="$1" expected="$2" actual="$3"
  if [[ "$expected" == "$actual" ]]; then
    pass
  else
    fail "$what" \
      "$(diff <(printf '%s\n' "$expected") <(printf '%s\n' "$actual") || true)"
  fi
}

assert_output_contains() {
  local needle="$1"
  if [[ "$RUN_OUTPUT" == *"$needle"* ]]; then
    pass
  else
    fail "setup output does not mention '$needle'" "$RUN_OUTPUT"
  fi
}

assert_output_lacks() {
  local needle="$1"
  if [[ "$RUN_OUTPUT" == *"$needle"* ]]; then
    fail "setup output unexpectedly mentions '$needle'" "$(printf '%s\n' "$RUN_OUTPUT" | grep -F -- "$needle")"
  else
    pass
  fi
}

assert_run_ok() {
  local what="$1"
  if ((RUN_STATUS == 0)); then
    pass
  else
    fail "$what exited with status $RUN_STATUS" "$RUN_OUTPUT"
  fi
}

# --- helpers -----------------------------------------------------------------

describe() {
  local path="$1"
  if [[ -L "$path" ]]; then
    printf 'symlink -> %s' "$(readlink "$path")"
  elif [[ -d "$path" ]]; then
    printf 'directory'
  elif [[ -e "$path" ]]; then
    printf 'regular file'
  else
    printf 'nothing'
  fi
}

# One line per entry under <dir>: type, permissions, path, and the link target
# or content checksum. Symlinks are recorded, not followed.
snapshot() {
  local dir="$1" path mode
  (
    cd "$dir"
    find . | LC_ALL=C sort | while IFS= read -r path; do
      # shellcheck disable=SC2012 # portable way to read a permission string
      mode="$(ls -ld "$path" | cut -c1-10)"
      if [[ -L "$path" ]]; then
        printf 'link %s %s -> %s\n' "$mode" "$path" "$(readlink "$path")"
      elif [[ -d "$path" ]]; then
        printf 'dir  %s %s\n' "$mode" "$path"
      else
        printf 'file %s %s %s\n' "$mode" "$path" "$(cksum <"$path")"
      fi
    done
  )
}

git_calls() {
  if [[ -f "$GIT_LOG" ]]; then
    cat "$GIT_LOG"
  fi
}

# Give everything under <dir> an old mtime and return a reference file that is
# newer than all of it, so `find -newer` reveals anything touched afterwards
# (including a symlink removed and recreated with the same target).
age_tree() {
  local dir="$1" marker="$2"
  find "$dir" -exec touch -h -t 200001010000 {} +
  touch -t 200101010000 "$marker"
}

build_toolbox() {
  local tool path bash_path
  mkdir -p "$TOOLS"
  for tool in bash sh make dirname date cat mkdir mv ln cp rm cmp readlink chmod; do
    path="$(command -v "$tool" || true)"
    if [[ -z "$path" ]]; then
      printf 'FAIL: %s is required to run the setup tests but was not found on PATH\n' "$tool"
      exit 1
    fi
    ln -s "$path" "$TOOLS/$tool"
  done

  bash_path="$(command -v bash)"
  # Fake `git clone`: record the call and create the destination. Anything
  # else is an unexpected git use and fails loudly.
  cat >"$TOOLS/git" <<EOF
#!$bash_path
printf '%s\n' "\$*" >>"\$GIT_STUB_LOG"
if [[ "\${1:-}" != "clone" ]]; then
  echo "git stub: unexpected command: \$*" >&2
  exit 1
fi
dest="\${!#}"
mkdir -p "\$dest"
: >"\$dest/.stub-clone"
EOF
  for tool in zsh voxtype; do
    printf '#!%s\nexit 0\n' "$bash_path" >"$TOOLS/$tool"
  done
  chmod +x "$TOOLS/git" "$TOOLS/zsh" "$TOOLS/voxtype"
}

start_scenario() {
  SCENARIO="$1"
  HOME_DIR="$TMP_ROOT/$SCENARIO/home"
  GIT_LOG="$TMP_ROOT/$SCENARIO/git.log"
  mkdir -p "$HOME_DIR"
}

# run_setup <make target> <backup dir> [make var=value...]: sets RUN_OUTPUT
# and RUN_STATUS.
run_setup() {
  local target="$1" backup="$2"
  shift 2
  RUN_STATUS=0
  RUN_OUTPUT="$(
    env -i \
      HOME="$HOME_DIR" \
      PATH="$TOOLS" \
      BACKUP_DIR="$backup" \
      AGENT_SKILLS_DIR="$NO_AGENT_SKILLS" \
      GIT_STUB_LOG="$GIT_LOG" \
      "$TOOLS/make" -C "$ROOT" --no-print-directory "$target" ${@+"$@"} 2>&1
  )" || RUN_STATUS=$?
}

# The end state every successful setup must reach, whatever HOME held before.
assert_setup_result() {
  local entry target source expected actual link

  for entry in "${EXPECTED_LINKS[@]}"; do
    target="$HOME_DIR/${entry%%|*}"
    source="$ROOT/${entry#*|}"
    assert_symlink "$target" "$source"
    if [[ -e "$source" ]]; then
      pass
    else
      fail "link source $source does not exist in the repo"
    fi
  done

  expected="$(printf '%s\n' "${EXPECTED_LINKS[@]}" | sed 's/|.*//' | LC_ALL=C sort)"
  actual="$(cd "$HOME_DIR" && find . -type l | sed 's|^\./||' | LC_ALL=C sort)"
  assert_text_eq "symlinks under HOME differ from EXPECTED_LINKS in bin/test_setup.sh (update it if the setup manifest changed)" \
    "$expected" "$actual"

  while IFS= read -r link; do
    [[ -z "$link" ]] && continue
    if [[ -e "$HOME_DIR/$link" ]]; then
      pass
    else
      fail "dangling symlink left behind: $HOME_DIR/$link" "$(describe "$HOME_DIR/$link")"
    fi
  done <<<"$actual"

  for entry in "${EXPECTED_COPIES[@]}"; do
    target="$HOME_DIR/${entry%%|*}"
    source="$ROOT/${entry#*|}"
    assert_regular_file "$target"
    assert_same_content "$source" "$target"
  done

  assert_regular_file "$HOME_DIR/.dotfiles.env"
  # printenv is a child of the sourcing shell, so it sees the variable only if
  # the file exports it; a plain assignment leaves this empty.
  actual="$(bash -c 'unset DOTFILES_DIR; . "$1" && printenv DOTFILES_DIR' _ "$HOME_DIR/.dotfiles.env" 2>&1 || true)"
  assert_text_eq "sourcing ~/.dotfiles.env should export DOTFILES_DIR (visible to child processes) as the repo path" "$ROOT" "$actual"

  for target in .gitconfig.local .bashrc.local .zshrc.local; do
    assert_regular_file "$HOME_DIR/$target"
  done

  for target in "${EXPECTED_CLONES[@]}"; do
    if [[ -f "$HOME_DIR/$target/.stub-clone" ]]; then
      pass
    else
      fail "dependency was not cloned to $HOME_DIR/$target" "git calls:
$(git_calls)"
    fi
  done
  assert_text_eq "number of git clone calls" "${#EXPECTED_CLONES[@]}" "$(git_calls | wc -l | tr -d ' ')"

  assert_missing "$NO_AGENT_SKILLS" "setup must not create the agent-skills repo"
}

# Run setup again on the current HOME and require that nothing changes.
assert_rerun_is_noop() {
  local before after marker="$TMP_ROOT/$SCENARIO/marker" backup="$TMP_ROOT/$SCENARIO/backup-rerun"
  local git_before touched

  age_tree "$HOME_DIR" "$marker"
  before="$(snapshot "$HOME_DIR")"
  git_before="$(git_calls)"

  run_setup setup "$backup"
  assert_run_ok "second make setup"

  after="$(snapshot "$HOME_DIR")"
  assert_text_eq "second run changed HOME" "$before" "$after"
  touched="$(find "$HOME_DIR" -newer "$marker")"
  assert_text_eq "second run rewrote paths without changing their content" "" "$touched"
  assert_missing "$backup" "second run must not back anything up"
  assert_output_lacks "Backed up"
  assert_text_eq "second run must not clone again" "$git_before" "$(git_calls)"
  # Paths already in place are counted, not listed, unless asked for.
  assert_output_lacks "already links to"
  assert_output_contains " 0 changed"

  run_setup setup "$backup" VERBOSE=1
  assert_run_ok "verbose rerun of make setup"
  # shellcheck disable=SC2088 # a literal ~: setup prints HOME as ~
  assert_output_contains "~/.bashrc already links to .bashrc"
  assert_output_contains " 0 changed"
}

# --- fixtures ----------------------------------------------------------------

# Real, differing configs in the way of every kind of setup write, plus
# per-machine files setup must leave alone.
seed_existing_configs() {
  mkdir -p "$HOME_DIR/.config/nvim" "$HOME_DIR/.config/pgcli" "$HOME_DIR/elsewhere/kanata"
  # Trailing newlines vary on purpose: two, one, and none.
  printf 'old bashrc\n\n' >"$HOME_DIR/.bashrc"
  printf 'old nvim init\n' >"$HOME_DIR/.config/nvim/init.lua"
  printf 'old pgcli config' >"$HOME_DIR/.config/pgcli/config"
  printf 'old dotfiles env\n' >"$HOME_DIR/.dotfiles.env"
  # Valid symlinks owned by something else: to a file, and to a directory.
  printf 'foreign gitconfig\n' >"$HOME_DIR/elsewhere/gitconfig"
  ln -s "$HOME_DIR/elsewhere/gitconfig" "$HOME_DIR/.gitconfig"
  printf 'foreign kanata\n' >"$HOME_DIR/elsewhere/kanata/config.kbd"
  ln -s "$HOME_DIR/elsewhere/kanata" "$HOME_DIR/.config/kanata"
  # Per-machine files and unrelated data.
  printf 'my identity\n' >"$HOME_DIR/.gitconfig.local"
  printf 'my secrets\n' >"$HOME_DIR/.bashrc.local"
  printf 'unrelated\n' >"$HOME_DIR/notes.txt"
}

# Dangling symlinks in the way of every kind of setup write: link targets, a
# copy target, and files setup writes directly.
BROKEN_LINKS=(
  '.bashrc'
  '.config/lazygit/config.yml'
  '.config/yamllint/config'
  '.dotfiles.env'
  '.gitconfig.local'
  '.zshrc.local'
)

seed_broken_symlinks() {
  local name
  mkdir -p "$HOME_DIR/.config/lazygit" "$HOME_DIR/.config/yamllint"
  for name in "${BROKEN_LINKS[@]}"; do
    ln -s "$HOME_DIR/missing/$name" "$HOME_DIR/$name"
  done
  # Stale link from an earlier layout of this repo; setup removes it outright.
  ln -s "$ROOT/.vimrc" "$HOME_DIR/.vimrc"
}

seed_nothing() { :; }

# --- scenarios ---------------------------------------------------------------

test_fresh_setup() {
  local backup mode
  start_scenario fresh
  backup="$TMP_ROOT/$SCENARIO/backup"

  run_setup setup "$backup"
  assert_run_ok "make setup on an empty HOME"
  assert_setup_result
  assert_missing "$backup" "an empty HOME has nothing to back up"
  assert_same_content "$ROOT/.gitconfig.local.example" "$HOME_DIR/.gitconfig.local"
  for mode in .bashrc.local .zshrc.local; do
    # shellcheck disable=SC2012 # portable way to read a permission string
    assert_text_eq "permissions of ~/$mode (holds secrets)" "-rw-------" \
      "$(ls -ld "$HOME_DIR/$mode" 2>/dev/null | cut -c1-10)"
  done
  assert_output_contains "No agent-skills repo at $NO_AGENT_SKILLS"

  assert_rerun_is_noop
}

test_existing_configs_are_backed_up() {
  local backup
  start_scenario existing
  backup="$TMP_ROOT/$SCENARIO/backup"
  seed_existing_configs

  run_setup setup "$backup"
  assert_run_ok "make setup over existing configs"
  assert_setup_result

  # Everything replaced is in the backup, unmodified, at its HOME-relative path.
  assert_text_eq "backup directory contents" \
    "./.bashrc
./.config/kanata
./.config/nvim/init.lua
./.config/pgcli/config
./.dotfiles.env
./.gitconfig" \
    "$(cd "$backup" 2>/dev/null && find . ! -type d | LC_ALL=C sort)"
  assert_regular_file "$backup/.bashrc"
  assert_file_bytes "$backup/.bashrc" $'old bashrc\n\n'
  assert_file_bytes "$backup/.config/nvim/init.lua" $'old nvim init\n'
  assert_file_bytes "$backup/.config/pgcli/config" 'old pgcli config'
  assert_file_bytes "$backup/.dotfiles.env" $'old dotfiles env\n'
  assert_symlink "$backup/.gitconfig" "$HOME_DIR/elsewhere/gitconfig"
  assert_symlink "$backup/.config/kanata" "$HOME_DIR/elsewhere/kanata"

  # What the replaced symlinks pointed at is untouched: nothing written
  # through them, nothing linked inside the directory.
  assert_file_bytes "$HOME_DIR/elsewhere/gitconfig" $'foreign gitconfig\n'
  assert_text_eq "contents of the directory ~/.config/kanata used to point at" \
    "config.kbd" "$(ls -A "$HOME_DIR/elsewhere/kanata")"
  assert_file_bytes "$HOME_DIR/elsewhere/kanata/config.kbd" $'foreign kanata\n'

  # Per-machine and unrelated files are preserved in place.
  assert_file_bytes "$HOME_DIR/.gitconfig.local" $'my identity\n'
  assert_file_bytes "$HOME_DIR/.bashrc.local" $'my secrets\n'
  assert_file_bytes "$HOME_DIR/notes.txt" $'unrelated\n'

  assert_rerun_is_noop
}

test_broken_symlinks() {
  local backup name
  start_scenario broken
  backup="$TMP_ROOT/$SCENARIO/backup"
  seed_broken_symlinks

  run_setup setup "$backup"
  assert_run_ok "make setup over broken symlinks"
  assert_setup_result

  # Each dangling link is moved aside as a link, never followed.
  for name in "${BROKEN_LINKS[@]}"; do
    assert_symlink "$backup/$name" "$HOME_DIR/missing/$name"
  done
  assert_missing "$HOME_DIR/missing" "setup must not write through a dangling symlink"
  assert_same_content "$ROOT/.gitconfig.local.example" "$HOME_DIR/.gitconfig.local"

  assert_missing "$HOME_DIR/.vimrc" "stale repo-owned link should be removed"
  assert_missing "$backup/.vimrc" "stale repo-owned link is removed, not backed up"

  assert_rerun_is_noop
}

# A foreign ~/.dotfiles.env symlink whose referent already holds exactly what
# setup writes must still be replaced by an independent regular file.
test_matching_env_symlink() {
  local backup referent content quoted_root
  start_scenario env-symlink
  backup="$TMP_ROOT/$SCENARIO/backup"
  referent="$HOME_DIR/elsewhere/dotfiles.env"
  printf -v quoted_root '%q' "$ROOT"
  content="export DOTFILES_DIR=$quoted_root"$'\n'
  mkdir -p "$HOME_DIR/elsewhere"
  printf '%s' "$content" >"$referent"
  ln -s "$referent" "$HOME_DIR/.dotfiles.env"

  run_setup setup "$backup"
  assert_run_ok "make setup over a matching ~/.dotfiles.env symlink"
  assert_setup_result

  assert_symlink "$backup/.dotfiles.env" "$referent"
  assert_regular_file "$HOME_DIR/.dotfiles.env"
  assert_file_bytes "$referent" "$content"
  # Proves the premise: the referent really did match what setup writes.
  assert_same_content "$referent" "$HOME_DIR/.dotfiles.env"

  assert_rerun_is_noop
}

# test_dry_run <scenario name> <seed function>
test_dry_run() {
  local before after touched marker backup
  start_scenario "$1"
  marker="$TMP_ROOT/$SCENARIO/marker"
  backup="$TMP_ROOT/$SCENARIO/backup"
  "$2"

  age_tree "$HOME_DIR" "$marker"
  before="$(snapshot "$HOME_DIR")"

  run_setup setup-dry-run "$backup"
  assert_run_ok "make setup-dry-run"

  after="$(snapshot "$HOME_DIR")"
  assert_text_eq "dry-run changed HOME" "$before" "$after"
  touched="$(find "$HOME_DIR" -newer "$marker")"
  assert_text_eq "dry-run rewrote paths without changing their content" "" "$touched"
  assert_missing "$backup" "dry-run must not create backups"
  assert_text_eq "dry-run must not invoke git" "" "$(git_calls)"
  assert_missing "$NO_AGENT_SKILLS" "dry-run must not create the agent-skills repo"
  # Guard against a vacuous pass: the run must actually have previewed work.
  assert_output_contains "dry-run: ln -s "
  assert_output_contains "dry-run: git clone "
  assert_output_contains " would change"
}

# --- main --------------------------------------------------------------------

build_toolbox

test_fresh_setup
test_existing_configs_are_backed_up
test_broken_symlinks
test_matching_env_symlink
test_dry_run dry-run-empty seed_nothing
test_dry_run dry-run-existing seed_existing_configs
test_dry_run dry-run-broken seed_broken_symlinks

SCENARIO="summary"
if ((failures > 0)); then
  printf '\nsetup tests: %d failure(s), %d assertion(s) passed (KEEP_TMP=1 keeps the fixtures)\n' "$failures" "$checks"
  exit 1
fi
printf 'setup tests: %d assertions passed\n' "$checks"
