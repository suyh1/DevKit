#!/usr/bin/env bash
# Sourced by both Unix launchers; start in the repository even when opened in Finder.
cd "$SCRIPT_DIR" || exit 1
if [ "$#" -gt 1 ] || { [ "$#" -eq 1 ] && [ "$1" != "--self-check" ]; }; then
  echo 'Usage: start-preview [--self-check]' >&2
  exit 1
fi
# A Finder launch may not have sourced the user's Rust environment. Prefer PATH.
if ! command -v cargo >/dev/null 2>&1 && [ -x "${HOME}/.cargo/bin/cargo" ]; then
  export PATH="$PATH:$HOME/.cargo/bin"
fi
if ! command -v cargo >/dev/null 2>&1; then
  echo 'Building the native desktop from source requires Cargo on PATH.' >&2
  exit 1
fi
exec cargo run --release --locked --manifest-path rust/native-workbench/Cargo.toml -- "$@"