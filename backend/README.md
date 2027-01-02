# Blood backend — migration and verification

This is the production backend source root on `experiment/blood-backend`. The former
Node gateway was retained during Phase 1; Phase 2 replaces it completely. `live.blood` is the existing
transport, freshly pinned and built with Blood 0.0.30; `main.blood` is the
original baseline fixture and `compat.blood` is a loopback-only test server.
Neither fixture server is a production application endpoint. Phase 2 implements all application logic here, after the live gate passed. The historical
`experiments/blood-poc` remains as a record and test fixture source.

## Reproducible tests

From the repository root at this branch:

```sh
docker build --target compatibility -t sparlatorium-blood-compat .
docker run --rm --network none sparlatorium-blood-compat
docker build --target test -t sparlatorium-blood-gateway-test .
docker run --rm --network none sparlatorium-blood-gateway-test
```

The first image builds/tests the actual Blood modules and runs the existing
OpenAI/Wyoming mock fixture plus the new persistent native HTTP compatibility
harness. The second runs the existing frontend/gateway regression contract.
Neither writes to a real Sparlatorium data volume. CI performs both on pushes
of the experimental branch. Nothing is pushed to the existing `dev` image.

### Live gate on docker01

Use the root Dockerfile directly from GitHub (no repository checkout required):

```sh
docker build --target compatibility -t sparlatorium-blood-compat \
  'https://github.com/stefanmd023/sparlatorium.git#experiment/blood-backend'
mkdir -p /data/sparlatorium-compat

docker run --rm --network host \
  -e PROBE_STRICT=1 \
  -v /data/sparlatorium-compat:/out \
  sparlatorium-blood-compat python3 probe_phonon.py
```

The probe uses 8581/8582/8583 (OpenAI) and 10201/10202/10203 (Wyoming), default
voice, the English/Italian/Korean and mixed-language samples. `results.json`
and audio/timing artifacts are written beneath the new output folder. Strict
mode treats experimental failures as failures, rather than silently accepting
an API incompatibility. Listen to the samples: an HTTP 200 and a WAV file do
not establish that an engine honored a requested language or voice.

## Local verification (2027-01-02)

Blood 0.0.30 native Linux amd64: compiler check and seven Blood unit tests
passed; old transport/mock fixture returned byte-identical PCM; the native
HTTP/LLM/cancellation/request-gate/shutdown harness passed. React typecheck
and build succeeded; all seven existing JavaScript application regression
tests passed against the upgraded transport. The compatibility CI also succeeded, and the strict live Phonon probe on
docker01 passed all 48 cases for EN/IT/KO over OpenAI and Wyoming
(`/data/sparlatorium-compat/probe-14i684pk`, operator-reported 2027-01-02).
This establishes transport compatibility, including experimental language
requests, not pronunciation quality. An actual configured LLM smoke test
and comparative live performance remain unverified.

## Phase 2 native application

- `server.blood`: production HTTP API, access gates, bounded worker pool and static files.
- `transport.blood`, `providers.blood`, `speech.blood`: native in-process transport, configuration, discovery and synthesis.
- `audio.blood`: PCM/WAV normalization and concatenation.
- `storage.blood`: SQLite metadata, atomic WAV storage, deletion and startup recovery.
- `llm.blood`: dynamic language/voice routes and validated local LLM drafts.
- `nativecheck.blood`: multilingual loopback adapter test; not shipped in production.

The production Docker stage contains the native executable and compiled frontend
only, plus Debian base system libraries. The compiler, Node, Python, FFmpeg and
compatibility executables are excluded. The tests execute actual production routes
using the same compiled native executable running on loopback. GitHub Actions
publishes the isolated candidate only if the compatibility, full regression
and runtime smoke gates pass.

Local Phase 2 verification: 13 Blood unit tests, native adapter fixture,
React typecheck/build, and six application/browser-cache tests passed. The
integration test verifies native persistence, recording deletion and restart
recovery, both TTS protocols, multilingual route and LLM validation, concurrent
generation limits, range requests, Basic auth and health check.

## Phase 1 acceptance criteria

- Compiler and first-party packages pinned and locked to 0.0.30.
- Existing transport fixture returns byte-identical HTTP/Wyoming PCM, rejects
  HTTP errors, and persists SQLite across reopening.
- Native WAV preserves signed PCM and can concatenate samples; resampling and
  FLAC lossless round-trip are covered by native unit tests; SQLite rollback
  is covered in addition to the earlier persistence probe.
- Native HTTP listener handles file delivery/ranges/HEAD, path containment,
  multilingual JSON and malformed or oversized bodies; slow mock LLM work
  should not block health checks; blocked HTTP stream cancellation should
  close the upstream socket promptly. Also test the pre-body authentication/
  origin/host gate, child process timeout and graceful SIGTERM exit.
- Existing Node/React integration suite remains green with the upgraded
  transport; these tests become API parity requirements during Phase 2.
- Real 48-case Phonon probe and subjective listening checks on docker01;
  use the previous v0.0.27 live-probe log as the performance reference.
- Optional live LLM smoke test against the configured LM Studio/Ollama
  endpoint (mock coverage is not proof of compatibility with the actual model).

The final implementation must re-run API parity/security and lifecycle tests
against actual production routes, including in-flight job draining, SQLite/file
consistency, worker saturation and bounded resources. The fixture proves the
underlying mechanisms, not production implementation correctness. Blood cryptography/TLS remain unaudited; target is trusted LAN HTTP.

Phase 2 uses the root Dockerfile and `portainer-compose.yaml` with an
isolated `blood-dev` image, 8091, and fresh `/data/sparlatorium-blood` data.
No migration of old recordings or database is planned.
