#!/usr/bin/env bash
# Shared source-preview launcher body sourced by start-preview-linux.sh and start-preview-mac.command.
set -u

cd "$SCRIPT_DIR" || exit 1

fail() {
  if [ "${DEVKIT_PREVIEW_PLATFORM:-linux}" = "macos" ]; then
    echo ""
    echo "$1"
    echo "DevKit preview could not start. See the message above."
    if [ -t 0 ]; then
      read -r -p "Press Enter to close..." _
    fi
  else
    echo "" >&2
    echo "$1" >&2
    echo "DevKit preview could not start. See the message above." >&2
  fi
  exit 1
}

node_compatible() {
  local bin="${1:-node}"
  command -v "$bin" >/dev/null 2>&1 || return 1
  "$bin" -e "const [maj, min] = process.versions.node.split('.').map(Number); process.exit(maj > 24 || (maj === 24 && min >= 11) ? 0 : 1)" >/dev/null 2>&1
}

CANDIDATE_DIRS=()
if [ -n "${DEVKIT_PREVIEW_EXTRA_PATHS+set}" ]; then
  if [ -n "$DEVKIT_PREVIEW_EXTRA_PATHS" ]; then
    IFS=':' read -r -a CANDIDATE_DIRS <<< "$DEVKIT_PREVIEW_EXTRA_PATHS"
  fi
elif [ "${DEVKIT_PREVIEW_PLATFORM:-linux}" = "macos" ]; then
  # Finder-launched .command shells may miss Homebrew or version-manager PATH entries.
  CANDIDATE_DIRS=(
    /opt/homebrew/bin
    /usr/local/bin
    "$HOME/.volta/bin"
    "$HOME/.asdf/shims"
    "$HOME/.local/share/mise/shims"
    "$HOME/.local/bin"
    "$HOME/.cargo/bin"
  )
else
  CANDIDATE_DIRS=(
    "$HOME/.volta/bin"
    "$HOME/.asdf/shims"
    "$HOME/.local/share/mise/shims"
    "$HOME/.local/bin"
    "$HOME/.cargo/bin"
    /usr/local/bin
  )
fi

# Append missing standard directories so tools like tar/unzip/cargo are reachable
# without shadowing an already-compatible node on PATH.
if [ "${#CANDIDATE_DIRS[@]}" -gt 0 ]; then
  for candidate in "${CANDIDATE_DIRS[@]}"; do
    if [ -d "$candidate" ] && [[ ":$PATH:" != *":$candidate:"* ]]; then
      PATH="$PATH:$candidate"
    fi
  done
fi

if ! node_compatible node && [ "${#CANDIDATE_DIRS[@]}" -gt 0 ]; then
  for candidate in "${CANDIDATE_DIRS[@]}"; do
    if [ -x "$candidate/node" ] && node_compatible "$candidate/node"; then
      PATH="$candidate:$PATH"
      break
    fi
  done
fi

if ! node_compatible node; then
  NVM_ROOT="${NVM_DIR:-$HOME/.nvm}"
  if [ -s "$NVM_ROOT/nvm.sh" ]; then
    # shellcheck disable=SC1090
    . "$NVM_ROOT/nvm.sh" >/dev/null 2>&1 || true
    if ! node_compatible node; then
      nvm use --silent 24 >/dev/null 2>&1 || true
    fi
  fi
  if ! node_compatible node && [ -d "$NVM_ROOT/versions/node" ]; then
    best_dir=""
    best_maj=0
    best_min=0
    best_pat=0
    for candidate_node in "$NVM_ROOT/versions/node"/*/bin/node; do
      [ -x "$candidate_node" ] || continue
      ver_dir="${candidate_node%/bin/node}"
      ver_dir="${ver_dir##*/}"
      ver="${ver_dir#v}"
      IFS='.' read -r maj min pat _ <<< "$ver"
      case "${maj:-}-${min:-}-${pat:-}" in
        *[!0-9-]*|--*) continue ;;
      esac
      maj="${maj:-0}"
      min="${min:-0}"
      pat="${pat:-0}"
      if [ "$maj" -gt 24 ] || { [ "$maj" -eq 24 ] && [ "$min" -ge 11 ]; }; then
        if node_compatible "$candidate_node"; then
          if [ "$maj" -gt "$best_maj" ] \
            || { [ "$maj" -eq "$best_maj" ] && [ "$min" -gt "$best_min" ]; } \
            || { [ "$maj" -eq "$best_maj" ] && [ "$min" -eq "$best_min" ] && [ "$pat" -gt "$best_pat" ]; }; then
            best_maj="$maj"
            best_min="$min"
            best_pat="$pat"
            best_dir="${candidate_node%/node}"
          fi
        fi
      fi
    done
    if [ -n "$best_dir" ]; then
      PATH="$best_dir:$PATH"
    fi
  fi
fi
export PATH

if ! node_compatible node; then
  fail "Install Node.js 24.11.0 or newer and make sure it is available on PATH."
fi

if ! command -v npm >/dev/null 2>&1; then
  fail "npm was not found on PATH. Check your Node.js installation."
fi

for tool in tar unzip; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    if [ "${DEVKIT_PREVIEW_PLATFORM:-linux}" = "macos" ]; then
      fail "$tool was not found on PATH."
    else
      fail "$tool was not found on PATH. Install $tool and try again."
    fi
  fi
done

node scripts/prepare-preview-rust.mjs "$@"
rust_status=$?
if [ "$rust_status" -eq 2 ]; then
  exit 0
elif [ "$rust_status" -ne 0 ]; then
  fail "Rust/Wasm preview preparation failed."
fi

if ! node -e "require.resolve('vite'); require.resolve('typescript'); require.resolve('electron')" >/dev/null 2>&1; then
  echo "Installing project dependencies..."
  npm ci --include=dev || fail "Failed to install project dependencies."
fi

echo "Building DevKit from the current source..."
npm run desktop -- --preview || fail "DevKit preview exited with an error."
