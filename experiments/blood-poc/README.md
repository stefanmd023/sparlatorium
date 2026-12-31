# Sparlatorium Blood backend experiment

This standalone spike evaluates Blood 0.0.27 as a possible backend for Sparlatorium. It is not application code, a production service, or a decision to replace FastAPI. It never uses live Phonon credentials, models or the LAN.

## What the proof tests

- HTTP: sends OpenAI-shaped POST /v1/audio/speech to a loopback mock; receives two distinct binary chunks (4,800 bytes of PCM). This tests the real Blood HTTP stream client, not real speech inference.
- Wyoming: sends a describe JSON event over TCP; checks that the response contains an info event. Full Wyoming synthesis and payload framing remain untested.
- FFmpeg: runs a fixed argument-array subprocess (no shell interpolation) to convert the received mono 24 kHz PCM to WAV.
- SQLite: inserts a voice record into an on-disk database, closes and reopens it, then queries the value.
- Concurrency: deterministic and real pool-task race tests. This is not yet a test of cancellation during an in-flight TTS stream or FFmpeg subprocess.
- Docker: reproducible build recipe and fixture runner; container execution must be verified separately.

All mock sockets bind to 127.0.0.1. The audio fixture is silence generated solely for transport/format checks. The experiment disables Blood's unaudited TLS implementation with its TlsNone layer; never use this setup on a production/public network.

## Local run

Requirements: Blood 0.0.27, Clang 16+ (validated with Clang 19.1.7), Python 3, Git, FFmpeg and permitted HTTPS access to fetch locked dependencies. Use the official installer for the pinned Blood release. The lockfile fixes the first-party dependency revision. No dependency is installed in Sparlatorium's main application.

```sh
blood pkg fetch
blood check
blood test
blood build poc.main -o sparlatorium-blood-poc
PATH="$PWD:$PATH" sh run_fixture.sh
```

Run from this directory. The fixture runner starts loopback servers, runs the compiled binary, and shuts the fixtures down. Results are fixture.pcm, fixture.wav and fixture.sqlite; they are disposable test data. The test binary will replace the fixture database's voice records and WAV at those paths, so do not run it in a directory with valuable files of the same name.

The native cancellation test intentionally uses real sleeps to exercise host task scheduling. Blood lint warns about those two sleeps, unlike the deterministic VM test.

## Docker (proposed)

```sh
docker build -t sparlatorium-blood-poc .
docker run --rm sparlatorium-blood-poc
```

No ports need to be published. This is an isolated fixture-runner image, not the production Sparlatorium web application.

## Decision gates remaining

- Validate Docker on a real Docker runner, then test on Stefan's actual Phonon HTTP and Wyoming endpoints with explicit configuration.
- Add actual Wyoming audio framing, timeout/error handling, live streaming cancel and bounded batch tests.
- Evaluate forward compatibility, security, dependency maturity, cold build time, resource use and operational maintainability. Keep React/TypeScript frontend and DESIGN.md unchanged until these gates are met.
- Avoid native Blood TLS/crypto for production; use an audited implementation or a trusted reverse proxy and verified upstream TLS handling. The upstream project explicitly calls those packages pre-alpha and unaudited.

## Validation — 2026-12-31

Tested in the isolated Linux x86-64 workspace with Blood 0.0.27 and Clang 19.1.7:

| Check | Result |
| --- | --- |
| `blood check` | Pass |
| `blood test` | 2 passed (deterministic and native task races) |
| `blood build poc.main` | Pass; stripped dynamically linked executable approximately 5.4 MiB |
| HTTP streaming | Pass; two chunks, 4,800 bytes |
| Wyoming describe mock | Pass (TCP discovery only) |
| FFmpeg conversion | Pass; ffprobe confirmed PCM signed 16-bit LE, mono, 24 kHz, 0.1 s |
| SQLite on-disk reopen | Pass |
| Fixture runner with compiled executable | Pass |
| Lint | Two intentional real-sleep warnings; not a clean lint exit |
| Docker build/run | Not run locally (Docker absent) |
| Live Phonon endpoints | Not tested |

Initial toolchain setup required a local Clang extraction and Git CA configuration appropriate to the isolated environment. The compiler and its cache/dependencies are not committed. A first dependency-aware check took appreciably longer than the starter project; no representative build-time/throughput benchmark was performed.
