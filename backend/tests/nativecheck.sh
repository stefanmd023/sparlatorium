#!/bin/sh
# Native application adapter parity, independent of the legacy gateway.
set -eu
MOCK_MULTILINGUAL=1 python3 mock_services.py &
fixture_pid=$!
trap 'kill "$fixture_pid" 2>/dev/null || true' EXIT INT TERM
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
timeout 90 sparlatorium-blood-nativecheck
