#!/bin/sh
set -eu
# A globally registered symlink can point to a bundle installed at any location.
launcher=$0
while [ -L "$launcher" ]; do
  target=$(readlink "$launcher")
  case "$target" in
    /*) launcher=$target ;;
    *) launcher=$(dirname "$launcher")/$target ;;
  esac
done
resources=$(CDPATH= cd -P "$(dirname "$launcher")/.." && pwd)
export ELECTRON_RUN_AS_NODE=1
exec "$resources/../MacOS/DevKit" "$resources/app.asar/server/desktop-plugin-cli.mjs" "$@"
