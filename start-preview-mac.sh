#!/bin/bash
set -u

CDPATH= cd -- "$(dirname "$0")" || exit 1

fail() {
  echo "$1" >&2
  exit 1
}

# Desktop staging includes a native macOS module available only for Apple Silicon.
supported_node() {
  command -v npm >/dev/null 2>&1 &&
    node -e "process.exit(process.platform === 'darwin' && process.arch === 'arm64' && parseInt(process.versions.node, 10) >= 24 ? 0 : 1)" >/dev/null 2>&1
}

select_node() {
  supported_node && return 0

  # Finder may open Terminal without the user's Homebrew or version-manager PATH.
  local candidate
  for candidate in \
    /opt/homebrew/opt/node@24/bin \
    /opt/homebrew/bin \
    /usr/local/bin \
    "$HOME/.volta/bin" \
    "$HOME/.asdf/shims" \
    "$HOME/.local/share/mise/shims" \
    "$HOME/.local/bin"; do
    if [ -x "$candidate/node" ] && PATH="$candidate:$PATH" supported_node; then
      export PATH="$candidate:$PATH"
      return 0
    fi
  done

  local nvm_script="${NVM_DIR:-$HOME/.nvm}/nvm.sh"
  [ -s "$nvm_script" ] || return 1
  # shellcheck disable=SC1090
  . "$nvm_script" --no-use >/dev/null 2>&1 || return 1
  nvm use 24 >/dev/null 2>&1 && supported_node && return 0
  nvm use default >/dev/null 2>&1 && supported_node
}

select_node || fail "DevKit preview requires an Apple Silicon Mac and Node.js 24+ (arm64) with npm."

for tool in tar unzip; do
  command -v "$tool" >/dev/null 2>&1 || fail "$tool was not found on PATH."
done

# Loading Electron can download its binary. Leave that to the visible launch step.
if ! node -e "for (const name of ['vite', 'typescript', 'fuse.js', 'electron']) require.resolve(name)" >/dev/null 2>&1; then
  echo "Installing project dependencies..."
  npm ci --include=dev || fail "Failed to install project dependencies."
fi

echo "Building DevKit from the current source..."
npm run desktop -- --preview || fail "DevKit preview exited with an error."
