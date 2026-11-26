#!/bin/sh
# Stop the Glacier Watch server using logs/server.pid
cd "$(dirname "$0")/.." || exit 1
if [ ! -f logs/server.pid ]; then echo "no logs/server.pid; not running?"; exit 0; fi
PID=$(cat logs/server.pid)
if kill -0 "$PID" 2>/dev/null; then kill "$PID" && echo "stopped $PID"; else echo "process $PID not running"; fi
rm -f logs/server.pid
