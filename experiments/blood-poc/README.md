# Sparlatorium Blood backend experiment

This standalone spike evaluates Blood 0.0.27 as a possible backend for Sparlatorium. It is not application code, a production service, or a decision to replace FastAPI. Its fixture mode never uses live Phonon credentials, models or the LAN; its opt-in live mode is documented below.

## What the proof tests

- HTTP: sends OpenAI-shaped POST /v1/audio/speech to a loopback mock; receives two distinct binary chunks (4,800 bytes of PCM). This tests the real Blood HTTP stream client, not real speech inference.
- Wyoming: sends a describe JSON event over TCP; checks that the response contains an info event. The original fixture only tests discovery; the stage 2 fixture below checks synthesis and payload framing.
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
blood build poc.live.main -o sparlatorium-blood-live
PATH="$PWD:$PATH" sh run_fixture.sh
```

Run from this directory. The fixture runner starts loopback servers, runs the compiled binary, and shuts the fixtures down. Results are fixture.pcm, fixture.wav and fixture.sqlite; they are disposable test data. The test binary will replace the fixture database's voice records and WAV at those paths, so do not run it in a directory with valuable files of the same name.

The native cancellation test intentionally uses real sleeps to exercise host task scheduling. Blood lint warns about those two sleeps, unlike the deterministic VM test.

## Docker

```sh
docker build -t sparlatorium-blood-poc .
docker run --rm sparlatorium-blood-poc
```

No ports need to be published. This is an isolated fixture-runner image, not the production Sparlatorium web application.

## Decision gates remaining

- Test on Stefan's actual Phonon HTTP and Wyoming endpoints with explicit configuration.
- Validate live Wyoming audio framing and error handling; add live streaming cancellation and bounded batch tests.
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
| Docker build/run | Original image passed GitHub Actions; Docker absent locally |
| Live Phonon endpoints | Not tested |

Initial toolchain setup required a local Clang extraction and Git CA configuration appropriate to the isolated environment. The compiler and its cache/dependencies are not committed. A first dependency-aware check took appreciably longer than the starter project; no representative build-time/throughput benchmark was performed.

## Stage 2 — live Phonon protocol probe

The second executable uses Blood for actual HTTP GET/POST streaming and Wyoming TCP event framing (including separate JSON metadata and binary payloads). The Python script merely schedules independent Blood calls, saves requests/logs and converts PCM to WAV with FFmpeg. It is not a web server.

On the Linux Docker host with the three Phonon instances, run:

```sh
docker build -t sparlatorium-blood-poc 'https://github.com/stefanmd023/sparlatorium.git#experiment/blood-poc:experiments/blood-poc'
mkdir -p /data/sparlatorium-poc
chown 10001:10001 /data/sparlatorium-poc
docker run --rm --network host \
  -v /data/sparlatorium-poc:/out \
  sparlatorium-blood-poc python3 probe_phonon.py
```

The example assumes Phonon ports are accessible from the Docker host's loopback interface. The probe creates a unique output folder per run. It does not modify any Phonon settings or models. Each endpoint receives a small number of sequential speech requests. You may set `PHONON_HOST` to an IPv4 address, `PHONON_PORTS` to a JSON object mapping names to HTTP/Wyoming port pairs, `PHONON_VOICE` to a known shared voice, `PHONON_SAMPLES` to a JSON object of language codes and example texts, or `PHONON_NATIVE_LANGS` to a JSON object mapping instance names to language codes. Default ports are 8581–8583 and 10201–10203 for Stefan's setup; these are fixture settings, not application defaults. The default voice uses the server's own default.

The report includes raw health/model/voice JSON, Wyoming info JSON, original requests, timing logs, PCM files, WAV files, and `results.json`. Baseline failures cause a nonzero exit; explicit language overrides and mixed-language speech are exploratory and do not. Listen to the files to judge intelligibility: a 200 response does not prove that the checkpoint speaks the requested language.

The lower-level CLI also accepts arbitrary request JSON. Examples inside the image (use `timeout 90` for all direct commands):

```sh
timeout 90 sparlatorium-blood-live get http://127.0.0.1:8581/v1/models /out/models.json
timeout 90 sparlatorium-blood-live post http://127.0.0.1:8581/v1/audio/speech /out/request.json /out/audio.pcm
timeout 90 sparlatorium-blood-live wy-info 127.0.0.1:10201 /out/wy-info.json
timeout 90 sparlatorium-blood-live wy-speak 127.0.0.1:10201 /out/wy-request.json /out/wy.pcm
```

For POST use raw OpenAI-compatible JSON (e.g. `{"model":"tts-1","input":"Hello!","voice":"default","language":"en","response_format":"pcm"}`). For Wyoming synthesis use its event data JSON (e.g. `{"text":"Hello!"}`). The Wyoming probe writes audio format metadata alongside the PCM. HTTP error bodies are saved with an `.error` suffix. Body size is capped at 32 MiB; Wyoming event header, data and payload are separately bounded. Do not expose this prototype to untrusted clients. HTTP TLS/auth, cancellation, production-grade framing and incremental playback are not validated here. In particular Wyoming inline-only and external-only event metadata are supported, but merged inline/external metadata has not been implemented.

The real Phonon language override changes text normalization, not the underlying checkpoint (see [upstream API documentation](https://github.com/gradium-ai/xn-ptts/blob/main/ptts-openai-server/README.md#the-openai-compatible-api)). Results are therefore expected to vary by checkpoint. No live LAN endpoints have been tested by the development environment.

Stage 2 local verification: Blood type check, both existing race tests, live binary build, HTTP discovery and streaming, Wyoming discovery plus two binary audio chunks, byte-for-byte audio equality, HTTP 404 error-file handling, and the Python matrix runner including FFmpeg WAV export all passed against loopback mocks. Docker revalidation is handled by the branch workflow.
