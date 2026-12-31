#!/bin/sh
set -eu
python3 mock_services.py &
fixture_pid=$!
trap 'kill "$fixture_pid" 2>/dev/null || true' EXIT INT TERM
# Mock services bind both local sockets before printing readiness. Allow bounded startup.
python3 - <<'PY'
import socket, time
for _ in range(40):
    try:
        with socket.create_connection(('127.0.0.1',18765), timeout=.25):
            break
    except OSError:
        time.sleep(.1)
else:
    raise SystemExit('mock HTTP server failed to start')
PY
sparlatorium-blood-poc
