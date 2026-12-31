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
tmp=$(mktemp -d)
trap 'kill "$fixture_pid" 2>/dev/null || true; rm -rf "$tmp"' EXIT INT TERM
printf '%s' '{"input":"test","voice":"default","response_format":"pcm"}' > "$tmp/http.json"
printf '%s' '{"text":"test"}' > "$tmp/wy.json"
timeout 90 sparlatorium-blood-live get http://127.0.0.1:18765/v1/models "$tmp/models.json"
timeout 90 sparlatorium-blood-live get http://127.0.0.1:18765/v1/audio/voices "$tmp/voices.json"
timeout 90 sparlatorium-blood-live post http://127.0.0.1:18765/v1/audio/speech "$tmp/http.json" "$tmp/http.pcm"
timeout 90 sparlatorium-blood-live wy-info 127.0.0.1:18766 "$tmp/info.json"
timeout 90 sparlatorium-blood-live wy-speak 127.0.0.1:18766 "$tmp/wy.json" "$tmp/wy.pcm"
cmp "$tmp/http.pcm" fixture.pcm
cmp "$tmp/wy.pcm" fixture.pcm
python3 - "$tmp" <<'PY'
import json, pathlib, sys
p = pathlib.Path(sys.argv[1])
assert json.loads((p/'models.json').read_text())['data'][0]['id'] == 'demo'
assert json.loads((p/'voices.json').read_text())['voices'][0] == 'demo'
assert json.loads((p/'info.json').read_text()) == {'tts': []}
PY
if timeout 90 sparlatorium-blood-live get http://127.0.0.1:18765/missing "$tmp/missing"; then
    echo 'Unexpected success for HTTP 404' >&2
    exit 1
fi
test -s "$tmp/missing.error"
test ! -e "$tmp/missing"
mkdir "$tmp/probes"
PHONON_PORTS='{"fixture":[18765,18766]}' PHONON_SAMPLES='{"en":"test"}' PROBE_OUTPUT="$tmp/probes" python3 probe_phonon.py
echo 'Live runner passed mock discovery and audio byte comparisons'
