#!/usr/bin/env bash
set -u

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR" || exit 1

fail() {
  echo ""
  echo "$1"
  echo "DevKit preview could not start. See the message above."
  if [ -t 0 ]; then
    read -r -p "Press Enter to close..." _
  fi
  exit 1
}

# Finder-launched .command shells may miss Homebrew or version-manager PATH entries.
for candidate in \
  /opt/homebrew/bin \
  /usr/local/bin \
  "$HOME/.volta/bin" \
  "$HOME/.asdf/shims" \
  "$HOME/.local/share/mise/shims" \
  "$HOME/.local/bin"; do
  if [ -d "$candidate" ] && [[ ":$PATH:" != *":$candidate:"* ]]; then
    PATH="$candidate:$PATH"
  fi
done
supported_node() {
  node -e "process.exit(Number(process.versions.node.split('.')[0]) < 24 ? 1 : 0)" >/dev/null 2>&1
}
if ! supported_node && [ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ]; then
  # shellcheck disable=SC1090
  if . "${NVM_DIR:-$HOME/.nvm}/nvm.sh" --no-use >/dev/null 2>&1; then
    nvm use 24 >/dev/null 2>&1 || nvm use default >/dev/null 2>&1 || true
  fi
fi
export PATH

if ! supported_node; then
  fail "Install Node.js 24 or newer and make sure it is available on PATH."
fi

if ! command -v npm >/dev/null 2>&1; then
  fail "npm was not found on PATH. Check your Node.js installation."
fi

for tool in tar unzip; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    fail "$tool was not found on PATH."
  fi
done

if ! node -e "require.resolve('vite'); require.resolve('typescript'); require.resolve('fuse.js'); require.resolve('@huggingface/transformers'); require('electron')" >/dev/null 2>&1; then
  echo "Installing project dependencies..."
  npm ci --include=dev || fail "Failed to install project dependencies."
fi

echo "Building DevKit from the current source..."
npm run desktop -- --preview || fail "DevKit preview exited with an error."
