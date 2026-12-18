#!/usr/bin/env bash
# Run Pi in Docker with the project and read-only host skill directories.
set -euo pipefail

usage() {
  printf '%s\n' \
    'Usage: pi-box [Pi arguments...]' \
    '       pi-box --build           Build/rebuild the pinned image' \
    '       pi-box --exec COMMAND... Run a CLI inside the same container boundary' \
    '       pi-box --launcher-help   Show this help' \
    '' \
    'Run from a project directory. Settings, login, and caches persist in a' \
    'Docker volume, separate from host Pi. First run builds the image.' \
    'Examples:' \
    '  pi-box' \
    '  pi-box auth login openai-codex --no-browser' \
    '  pi-box -p "Run the tests and fix failures"' \
    '' \
    'Host Pi and ~/.agents/skills directory skills are mounted read-only.' \
    'PI_BOX_VERSION overrides the pinned Pi version (default: 1.9.1).'
}

if [[ "${1:-}" == --launcher-help ]]; then
  usage
  exit 0
fi

if [[ "${1:-}" == --exec && $# == 1 ]]; then
  echo 'pi-box: --exec requires a command.' >&2
  exit 2
fi

if ! command -v docker >/dev/null 2>&1; then
  echo 'pi-box: Docker is required.' >&2
  exit 1
fi
if ! docker info --format '{{.ServerVersion}}' >/dev/null; then
  echo 'pi-box: cannot reach Docker. Start Docker and check your access.' >&2
  exit 1
fi

uid="$(id -u)"
gid="$(id -g)"
version="${PI_BOX_VERSION:-1.9.1}"
if [[ ! "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+([.-][a-zA-Z0-9.-]+)?$ ]]; then
  echo 'pi-box: PI_BOX_VERSION must be a version number, not a tag or path.' >&2
  exit 1
fi
if [[ "$uid" == 0 ]]; then
  echo 'pi-box: run as your regular user, not root.' >&2
  exit 1
fi

root="$(dirname "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")")"
image="pi-box:${version}-${uid}-${gid}"
build_image() {
  docker build \
    --build-arg "PI_VERSION=$version" \
    --build-arg "USER_UID=$uid" \
    --build-arg "USER_GID=$gid" \
    --tag "$image" "$root/pi/box"
}

if [[ "${1:-}" == --build ]]; then
  if [[ $# != 1 ]]; then
    echo 'pi-box: --build takes no arguments.' >&2
    exit 1
  fi
  build_image
  exit
fi

project="$(pwd -P)"
if [[ "$project" == / || "$project" == "$(realpath "$HOME")" ]]; then
  echo 'pi-box: run from a project directory, not / or your home directory.' >&2
  exit 1
fi
# Docker's --mount CSV syntax cannot represent these source paths safely.
check_mount_path() {
  if [[ "$1" == *','* || "$1" == *$'\n'* || "$1" == *'"'* ]]; then
    echo 'pi-box: mount paths containing commas, quotes, or newlines are unsupported.' >&2
    exit 1
  fi
}
check_mount_path "$project"

# Portable stand-ins for GNU `realpath -e` and `realpath --no-symlinks`, which
# macOS's realpath lacks.
# Resolve an existing directory, following symlinks.
resolve_dir() {
  (cd -P -- "$1" && pwd -P)
}
# Normalize an absolute path lexically (drop `.`, `..` and repeated slashes)
# without touching the filesystem or following symlinks.
normalize_path() {
  local part
  local -a parts=() out=()
  IFS=/ read -r -d '' -a parts < <(printf '%s' "$1") || true
  for part in "${parts[@]}"; do
    case "$part" in
      ''|.) ;;
      ..) if (( ${#out[@]} )); then unset 'out[${#out[@]}-1]'; fi ;;
      *) out+=("$part") ;;
    esac
  done
  if (( ${#out[@]} )); then
    (IFS=/; printf '/%s\n' "${out[*]}")
  else
    printf '/\n'
  fi
}

skill_mounts=()
skill_args=()
resolved_skills=()
host_agent_dir="${PI_CODING_AGENT_DIR:-${PI_AGENT_DIR:-$HOME/.pi/agent}}"
for skill_path in "$host_agent_dir/skills/"* "$HOME/.agents/skills/"*; do
  # Missing roots, broken links, and non-skill entries expose no host files.
  if [[ ! -d "$skill_path" || ! -f "$skill_path/SKILL.md" ]]; then continue; fi
  skill_source="$(resolve_dir "$skill_path")"
  check_mount_path "$skill_source"
  # Resolve host discovery symlinks, but never mount their parent directories.
  duplicate=0
  for resolved in "${resolved_skills[@]}"; do
    if [[ "$resolved" == "$skill_source" ]]; then duplicate=1; break; fi
  done
  if (( duplicate )); then continue; fi
  resolved_skills+=("$skill_source")
  skill_id="$(printf '%s' "$skill_source" | sha256sum)"
  skill_target="/mnt/pi-box-skills/${skill_id:0:16}"
  skill_mounts+=(--mount "type=bind,source=$skill_source,target=$skill_target,readonly")
  skill_args+=(--skill "$skill_target")
done

common_dir=''
# Host Git overrides must not redirect discovery away from this checkout.
git_metadata() (
  unset GIT_DIR GIT_COMMON_DIR GIT_WORK_TREE
  git -C "$project" rev-parse "$@"
)
if [[ -L "$project/.git" ]]; then
  echo 'pi-box: symlinked .git entries are unsupported; use canonical Git paths.' >&2
  exit 1
fi
if [[ -f "$project/.git" ]]; then
  git_dir="$(git_metadata --absolute-git-dir)"
  candidate="$(git_metadata --path-format=absolute --git-common-dir)"
  # Only mount a verified linked-worktree common directory, never an arbitrary
  # external gitdir (e.g. a submodule, separate-git-dir, or malformed pointer).
  if [[ "$(dirname "$git_dir")" == "$candidate/worktrees" ]]; then
    # The unchanged gitfile must resolve through paths actually mounted in the
    # container. A host-only symlink alias would otherwise fail after launch.
    git_pointer="$(< "$project/.git")"
    git_pointer="${git_pointer#gitdir: }"
    if [[ "$git_pointer" != /* ]]; then
      git_pointer="$project/$git_pointer"
    fi
    if [[ "$(normalize_path "$git_pointer")" != "$git_dir" ]]; then
      echo 'pi-box: symlinked Git metadata pointers are unsupported; use canonical Git paths.' >&2
      exit 1
    fi
    if [[ -L "$git_dir/commondir" ]]; then
      echo 'pi-box: symlinked commondir files are unsupported; use canonical Git paths.' >&2
      exit 1
    fi
    common_pointer="$(< "$git_dir/commondir")"
    if [[ "$common_pointer" != /* ]]; then
      common_pointer="$git_dir/$common_pointer"
    fi
    if [[ "$(normalize_path "$common_pointer")" != "$candidate" ]]; then
      echo 'pi-box: symlinked commondir pointers are unsupported; use canonical Git paths.' >&2
      exit 1
    fi
    common_dir="$candidate"
    check_mount_path "$common_dir"
    if [[ "$common_dir" == / || "$common_dir" == "$(realpath "$HOME")" || "$project" == "$common_dir/"* ]]; then
      echo 'pi-box: refusing an overly broad shared Git metadata mount.' >&2
      exit 1
    fi
    printf 'pi-box: linked worktree; shared Git metadata is writable: %s\n' "$common_dir" >&2
  elif [[ "$git_dir" != "$project/"* ]]; then
    echo 'pi-box: external Git metadata is supported only for linked worktrees.' >&2
    exit 1
  fi
fi

if ! docker image inspect "$image" >/dev/null 2>&1; then
  build_image
fi

# A stable, unique working directory keeps /continue sessions project-specific.
project_id="$(printf '%s' "$project" | sha256sum)"
workdir="/workspace/${project_id:0:16}"
if [[ -n "$common_dir" ]]; then
  # Keep both the .git pointer and Git's worktree backlinks valid without
  # editing host metadata or setting GIT_DIR/GIT_WORK_TREE for every command.
  workdir="$project"
fi
args=(run --rm --init --interactive
  --user "$uid:$gid"
  --cap-drop ALL
  --security-opt no-new-privileges
  --security-opt "seccomp=$root/pi/box/seccomp/chromium.json"
  --pids-limit 512
  --shm-size 1g
  --read-only
  --tmpfs '/tmp:rw,exec,nosuid,nodev,size=2g'
  --env HOME=/home/node
  --env "TERM=${TERM:-xterm-256color}"
  --mount "type=bind,source=$project,target=$workdir"
  --mount "type=volume,source=pi-box-home-$uid,target=/home/node"
  --workdir "$workdir")
args+=("${skill_mounts[@]}")
if [[ -n "$common_dir" ]]; then
  args+=(--mount "type=bind,source=$common_dir,target=$common_dir")
fi
if [[ -t 0 && -t 1 ]]; then
  args+=(--tty)
fi
# Preserve color capability through Docker/tmux without forwarding arbitrary env.
if [[ -n "${COLORTERM:-}" ]]; then
  args+=(--env "COLORTERM=$COLORTERM")
fi
# Do not forward host credentials, sockets, settings, or unrelated environment.
# Pi dispatches subcommands only when the command is the first argument.
# Trust flags belong on agent launches, not in front of auth/install/etc.
case "${1:-}" in
  --exec|auth|mcp|install|remove|uninstall|update|list|config)
    exec docker "${args[@]}" "$image" "$@"
    ;;
  *)
    # Ignore project-local executable configuration unless opted into.
    exec docker "${args[@]}" "$image" \
      --theme /opt/pi-box/themes/one-dark-tmux.json \
      --use-theme one-dark-tmux "${skill_args[@]}" --no-approve "$@"
    ;;
esac
