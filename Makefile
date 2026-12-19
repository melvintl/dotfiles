.PHONY: help check check-smoke test-setup test-doctor setup setup-dry-run setup-links setup-bootstrap setup-pi setup-pi-dry-run setup-claude setup-claude-dry-run doctor fmt install-macos install-debian install-centos

help:
	@echo "Machine setup:"
	@echo "  make install-macos   - Install/upgrade macOS tooling"
	@echo "  make install-debian  - Install Debian/Ubuntu tooling"
	@echo "  make install-centos  - Install CentOS tooling"
	@echo "  make setup           - Symlink configs and clone shell/tmux deps (idempotent; also run after git pull)"
	@echo "  make setup-dry-run   - Preview what setup would change"
	@echo "  make setup-links     - Setup subset: symlink/copy configs only"
	@echo "  make setup-bootstrap - Setup subset: clone shell/tmux deps only"
	@echo "  make doctor          - Report links, tool versions and config requirements"
	@echo ""
	@echo "Pi setup (optional):"
	@echo "  make setup-pi         - Apply Pi config (separate from setup)"
	@echo "  make setup-pi-dry-run - Preview Pi config changes"
	@echo ""
	@echo "Claude Code setup (optional):"
	@echo "  make setup-claude         - Link claude/CLAUDE.md into ~/.claude"
	@echo "  make setup-claude-dry-run - Preview Claude Code config changes"
	@echo ""
	@echo "Repo development:"
	@echo "  make check           - Repo checks: syntax/lint/format + setup integration tests (fast; run locally before pushing)"
	@echo "  make test-setup      - Only the setup integration tests (throwaway HOME, offline; part of check)"
	@echo "  make test-doctor     - Only the doctor regression tests (isolated tools/HOME, offline; part of check)"
	@echo "  make check-smoke     - check + boot Neovim headless with plugins (slow; what CI runs)"
	@echo "  make fmt             - Format Neovim Lua config with stylua"
	@echo ""
	@echo "Sync this machine after a PR merged elsewhere:"
	@echo "  git pull && make setup   (links are live on pull; setup adds any new links/clones)"
	@echo "  then reload affected apps: tmux prefix+r, restart nvim"

install-macos:
	bash bin/new_macos.sh

install-debian:
	bash bin/new_debian.sh

install-centos:
	bash bin/new_centos.sh

setup:
	bash bin/quick_setup.sh

setup-dry-run:
	bash bin/quick_setup.sh --dry-run

setup-links:
	bash bin/quick_setup.sh --links-only

setup-bootstrap:
	bash bin/quick_setup.sh --bootstrap-only

setup-pi:
	bash bin/pi_setup.sh

setup-pi-dry-run:
	bash bin/pi_setup.sh --dry-run

setup-claude:
	bash bin/claude_setup.sh

setup-claude-dry-run:
	bash bin/claude_setup.sh --dry-run

doctor:
	bash bin/quick_setup.sh --doctor

check:
	bash bin/check.sh

test-setup:
	bash bin/test_setup.sh

test-doctor:
	python3 -B -m unittest discover -s tests -p 'test_doctor.py'

check-smoke:
	RUN_NVIM_SMOKE=1 bash bin/check.sh

fmt:
	stylua nvim
