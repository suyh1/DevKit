#!/usr/bin/env bash
set -u
case "$0" in */*) SCRIPT_DIR="$(cd "${0%/*}" && pwd)" ;; *) SCRIPT_DIR="$(pwd)" ;; esac
# shellcheck source=scripts/preview-unix.sh
. "$SCRIPT_DIR/scripts/preview-unix.sh" "$@"
