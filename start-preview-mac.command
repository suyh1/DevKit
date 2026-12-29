#!/bin/bash

# Keep a Finder-launched Terminal open on error so the message stays visible.
/bin/bash "$(dirname "$0")/start-preview-mac.sh"
status=$?
if [ "$status" -ne 0 ] && [ -t 0 ]; then
  read -r -p "Press Enter to close..." _
fi
exit "$status"
