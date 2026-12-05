# Setup

## Point to NeoVim setup
- Needs Neovim 0.12+ (the nvim-treesitter `main` branch requires it;
  `vim.lsp.config`/`vim.lsp.enable` need 0.11+). Distro packages are often
  older; use the [official release](https://github.com/neovim/neovim/releases)
  if so.
- `mkdir -p ~/.config`
- `ln -s ~/myprojects/dotfiles/nvim ~/.config/nvim`


## Other binaries that are required

Install these with your system's package manager:

- `git`, `make` and a C compiler: lazy.nvim clones plugins and some have a
  build step.
- `tree-sitter` CLI: the nvim-treesitter `main` branch shells out to it to
  build parsers. Without it, every startup re-downloads all parsers and fails
  compiling with `ENOENT: no such file or directory (cmd): 'tree-sitter'`.
  - macOS: `brew install tree-sitter-cli` — note the `-cli` suffix; the plain
    `tree-sitter` formula is only the C library and ships no binary.
  - Arch: `sudo pacman -S tree-sitter-cli`
  - Debian/Ubuntu: not packaged; use `npm install -g tree-sitter-cli` or
    `cargo install tree-sitter-cli`.
- `ripgrep`: used by Telescope live grep.
- `fzf` and `direnv`: optional, used outside Neovim.

## Language servers

### To setup jedi server:

```bash
python3 -m pip install --user pipx
# python3 -m pip install --user pipx --break-system-packages
python3 -m pipx ensurepath
pipx install jedi-language-server
```

### To setup TypeScript language server:

```bash
# Install TypeScript language server
npm install -g typescript typescript-language-server

# Install ESLint for linting
npm install -g eslint

# Install Prettier for formatting
npm install -g prettier
```

See `docs/typescript-setup.md` for more detailed TypeScript setup instructions.

### To setup the Lua language server (optional):

Used by `lazydev.nvim` to give completion/hover/diagnostics for the Neovim Lua
API (`vim.*`) while editing this config. `lua_ls` is already enabled in
`lua/custom/lsp.lua`; it only needs the binary. Without it Neovim skips the
server silently (one line in `lsp.log`) and `lazydev` stays inert.

```bash
# Arch
sudo pacman -S lua-language-server

# macOS
brew install lua-language-server

# Debian/Ubuntu (or download a release from the LuaLS GitHub)
# sudo apt install lua-language-server
```

### To setup the Terraform language server:

`terraformls` is enabled in `lua/custom/lsp.lua` and attaches to `*.tf` and
`*.tfvars`. It needs `terraform-ls`, plus `terraform` itself, which it calls
for validation and formatting; ALE also runs `terraform fmt` on save and
`tflint` when installed. Install all three with
`mise use -g terraform terraform-ls tflint` — per-platform options in
[INSTALL.md](../INSTALL.md#terraform).

## Send code to an agent

Select code and press `<leader>as` (Space, a, s) to paste it with its file/line
location into the first Claude Code (`claude`) or pi (`pi`) pane, by pane index,
in Neovim's current tmux window. The agent must be running directly in that pane.
After pasting, focus switches to the agent pane so you can review and submit.
No picker, new agent, or automatic Enter.
If no agent is found, a notification is shown. Requires only tmux, no extra plugin.

To review an agent's work, press `<leader>gr` to open diffview on everything the
branch changes, uncommitted edits included, against where it forked from the
default branch (`origin/HEAD`, else `main`). Then:

| Key | Action |
| --- | --- |
| `<leader>ac` | Comment on the selection (or cursor line); queued and marked in the buffer |
| `<leader>aS` | Paste all queued comments, with their code, to the agent as one message |
| `<leader>al` | List queued comments in the quickfix list |
| `<leader>ax` | Clear queued comments |

Comments on a diff's old side carry the commit, e.g. `src/app.py:10-12 (at 1a2b3c4d5e6)`.

## Fonts

Install patched nerd fonts (eg JetBrains Mono) on the terminal 
Change the below in the `lua/plugins/look_n_feel.lua` file if you dont want to show icons
```lua
        icons_enabled = false,
```
