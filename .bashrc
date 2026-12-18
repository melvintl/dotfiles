# shellcheck shell=bash
# Tracked in ~/myprojects/dotfiles — symlinked to ~/.bashrc by bin/quick_setup.sh
# Base layout comes from Omarchy's default ~/.bashrc; keep overrides at the bottom.

# Omarchy environment (OMARCHY_PATH + PATH), needed even for non-interactive shells
[[ -r /usr/share/omarchy/default/bash/env-bootstrap ]] && source /usr/share/omarchy/default/bash/env-bootstrap

# If not running interactively, don't do anything else (leave this above the rc source)
[[ $- != *i* ]] && return

# All the default Omarchy aliases and functions
# (don't mess with these directly, just overwrite them here!)
[[ -r "$OMARCHY_PATH/default/bash/rc" ]] && source "$OMARCHY_PATH/default/bash/rc"

# Shared with .zshrc
DOTFILES="$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")"
[[ -r "$HOME/.dotfiles.env" ]] && source "$HOME/.dotfiles.env"
export DOTFILES_DIR="${DOTFILES_DIR:-$DOTFILES}"
[[ -r "$DOTFILES_DIR/shell/common.sh" ]] && source "$DOTFILES_DIR/shell/common.sh"

if command -v workmux >/dev/null 2>&1; then
  eval "$(workmux completions bash)"
  complete -F _workmux_dynamic -o bashdefault -o default wm
fi

# Terraform's completion is the binary itself (`terraform -install-autocomplete`
# would append a hard-coded, version-specific path here instead).
command -v terraform >/dev/null 2>&1 && complete -o nospace -C terraform terraform

alias ll=ls # specifically for omarchy

# Rust toolchain (rustup), only where it is installed.
[[ -r ~/.cargo/env ]] && . ~/.cargo/env

# Machine-local (untracked): API keys, client PATHs. Keep last so it wins.
[[ -r ~/.bashrc.local ]] && source ~/.bashrc.local
