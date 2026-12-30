#!/usr/bin/env bash
# Read-only tool diagnostics, sourced by quick_setup.sh only in doctor mode.
# Findings go through its report(): ok, warn, or skip for an optional tool
# that is not installed.
# Minimums: nvim/README.md, .tmux.conf, .zshrc.
# tmux's extended-keys-format needs 3.5 (https://github.com/tmux/tmux/blob/3.5/CHANGES).
# Tree-sitter's minimum comes from the README at the nvim-treesitter commit
# in nvim/lazy-lock.json:
# https://github.com/nvim-treesitter/nvim-treesitter/blob/9a168f6357ed21c3a636e1727bc7d382abc451b8/README.md#requirements
# Recheck these minimums when updating the configuration/plugin lock.

# Compare numeric cores without GNU sort -V, shell integer overflow, or octal
# interpretation. Suffixes are kept in the displayed version (e.g. tmux 3.3a,
# NVIM v0.12.0-dev); the pinned plugin explicitly supports Neovim nightly.
doctor_version_ge() {
  awk -v detected="$1" -v minimum="$2" 'BEGIN {
    split(detected, d, "."); split(minimum, m, ".")
    for (i = 1; i <= 3; i++) {
      if (d[i]+0 > m[i]+0) exit 0
      if (d[i]+0 < m[i]+0) exit 1
    }
    exit 0
  }'
}

doctor_version() {
  local cmd="$1" flag="$2" pattern="$3" minimum="$4" purpose="$5" hint="$6"
  local output version core requirement status suffix
  requirement="$purpose"
  [[ -z "$minimum" ]] || requirement=">= $minimum; $purpose"
  if ! command -v "$cmd" >/dev/null 2>&1; then
    # No minimum means nothing here depends on the tool.
    status=warn
    [[ -n "$minimum" ]] || status=skip
    report "$status" "$cmd not found ($requirement); $hint"
    return 0
  fi
  # Parse stdout only: loader warnings on stderr must not hide a valid
  # version. A failed probe is still unverified even with plausible stdout.
  # Never start an editor/server or source shell code.
  # Even `nvim --version` opens its log, creating ~/.local/state/nvim/nvim.log
  # in a HOME that has none; NVIM_LOG_FILE keeps doctor read-only. Only nvim
  # gets it: every other tool is probed with the environment unchanged.
  local probe_failed=0
  if [[ "$cmd" == nvim ]]; then
    output=$(NVIM_LOG_FILE=/dev/null "$cmd" "$flag" 2>/dev/null) || probe_failed=1
  else
    output=$("$cmd" "$flag" 2>/dev/null) || probe_failed=1
  fi
  if ((probe_failed)); then
    report warn "$cmd version probe failed ($requirement); check $cmd $flag and PATH; $hint"
    return 0
  fi
  output=${output%%$'\n'*}
  output=${output%$'\r'}
  if [[ ! "$output" =~ $pattern ]]; then
    report warn "$cmd version unknown [$output] ($requirement); check $cmd $flag and PATH; $hint"
    return 0
  fi
  version=${BASH_REMATCH[1]}
  core=${BASH_REMATCH[2]}
  suffix=${version#"$core"}
  status=ok
  if [[ -n "$minimum" ]] && ! doctor_version_ge "$core" "$minimum"; then
    # .zshrc only sources the legacy file when fzf itself is present. Match
    # its -f test, but don't execute the file or `fzf --zsh` in doctor.
    if [[ "$cmd" == fzf && -f "$HOME/.fzf.zsh" ]]; then
      report ok "fzf $version ($requirement); legacy fallback ~/.fzf.zsh available"
      return 0
    fi
    status=warn
  elif [[ -n "$minimum" && "$suffix" == -* ]]; then
    # Check the numeric minimum first: an old prerelease is definitely old,
    # not merely unverified. Neovim dev/nightly builds are explicitly allowed.
    case "$cmd:$suffix" in
      nvim:-dev*|nvim:-nightly*) ;;
      *)
        report warn "$cmd $version ($requirement); prerelease compatibility unverified; $hint"
        return 0
        ;;
    esac
  fi
  if [[ "$status" == ok ]]; then
    report ok "$cmd $version ($requirement)"
  else
    report "$status" "$cmd $version ($requirement); $hint"
  fi
}

doctor_tools() {
  # Anchored, tool-specific formats: don't mistake a random number in an
  # error message for the version. Allow release/build suffixes and metadata.
  local semver='([0-9]+\.[0-9]+\.[0-9]+)'
  local suffix='([-+][[:alnum:]][[:alnum:].+-]*)?'
  doctor_version nvim --version "^NVIM v?($semver$suffix)$" 0.12.0 \
    'Neovim config / nvim-treesitter' \
    'install Neovim >= 0.12 from official releases; see nvim/README.md'
  doctor_version tmux -V '^tmux (([0-9]+\.[0-9]+(\.[0-9]+)?)([a-z]+|-rc[0-9]+)?)$' 3.5 \
    '.tmux.conf extended-keys-format' \
    'install/upgrade tmux >= 3.5 (brew install tmux / apt install tmux; check the packaged version; see INSTALL.md)'
  # fzf releases can omit the patch (0.48); Debian prints e.g. 0.29 (debian).
  # The numeric comparator treats an omitted patch as zero.
  local fzf_version='([0-9]+\.[0-9]+(\.[0-9]+)?)'
  doctor_version fzf --version "^($fzf_version$suffix)([[:space:]]+\\([^()]*\\))?$" 0.48.0 \
    'native zsh integration; older versions can use ~/.fzf.zsh' \
    'install/upgrade fzf >= 0.48 (brew install fzf; Linux upstream install: see INSTALL.md); for older installed fzf, install legacy bindings with ~/.fzf/install --key-bindings --completion --no-update-rc'
  doctor_version tree-sitter --version "^tree-sitter ($semver$suffix)([[:space:]]+\\([^()]*\\))?$" 0.26.1 \
    'nvim-treesitter parser builds' \
    'install/upgrade tree-sitter-cli via your package manager or cargo install tree-sitter-cli (not npm; see nvim/README.md)'
  doctor_version stylua --version "^stylua ($semver$suffix)$" '' \
    'optional repo development; no minimum specified; CI pins 2.4.0' \
    'brew install stylua / cargo install stylua (only needed for make fmt / Lua format checks)'

  local cmd
  for cmd in git zsh rg fd jq lazygit delta glow leaf hunk workmux; do
    if command -v "$cmd" >/dev/null 2>&1; then
      report ok "$cmd found"
    else
      report warn "$cmd not found; see INSTALL.md for installation instructions"
    fi
  done
  # Only needed on machines that edit Terraform.
  for cmd in terraform terraform-ls tflint; do
    if command -v "$cmd" >/dev/null 2>&1; then
      report ok "$cmd found"
    else
      report skip "$cmd not found (optional); see INSTALL.md for installation instructions"
    fi
  done
}
