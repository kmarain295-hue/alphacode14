#!/bin/bash
# True double-fork daemon for the dev server
# This fully detaches from the controlling terminal/session

cd /home/z/alphacode9

# First fork
(
  # Second fork - this is the actual daemon
  (
    # Redirect all I/O
    exec 0</dev/null
    exec 1>>/home/z/my-project/dev.log
    exec 2>>/home/z/my-project/dev.log
    
    # Start the watchdog loop
    while true; do
      pnpm run dev
      echo "[watchdog $(date)] dev server exited, restarting in 3s..."
      sleep 3
    done
  ) &
  # Exit the first fork immediately
  exit 0
) &
# Exit the parent
exit 0
