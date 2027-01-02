# Native Blood backend

Sparlatorium runs a single native Blood 0.0.30 executable with a static React
frontend. The original Node gateway and experimental deployments are superseded.
The current source root is `backend/`; the original proof of concept is retained
in Git history on the [historical proof-of-concept branch](https://github.com/stefanmd023/sparlatorium/tree/experiment/blood-poc).

## Modules

- `server.blood`: HTTP API, access gates, bounded worker pool and static files.
- `transport.blood`, `providers.blood`, `speech.blood`: in-process transport, configuration, discovery and synthesis.
- `audio.blood`: PCM/WAV normalization and concatenation.
- `storage.blood`: SQLite metadata, atomic WAV storage, deletion and startup recovery.
- `llm.blood`: dynamic language/voice routes and validated local LLM drafts.
- `live.blood`, `main.blood`, `compat.blood`, `nativecheck.blood`: compatibility fixtures and live probe CLI; not shipped in production.

The production Docker stage contains the native executable and compiled frontend
only, plus Debian base system libraries. The compiler, Node, Python, FFmpeg and
compatibility executables are excluded.

## Reproducible tests

From the repository root:

```sh
docker build --target compatibility -t sparlatorium-compat .
docker run --rm --network none sparlatorium-compat
docker build --target test -t sparlatorium-test .
docker run --rm --network none sparlatorium-test
```

Both images test actual compiled Blood code against loopback-only mock services.
The second tests the production API and frontend cache contract. Neither writes
to a real Sparlatorium data volume. The development CI builds these images and
the production runtime, verifies its health check and lack of build tools, then
publishes `dev` and the commit-specific tag only if all gates pass.

### Live protocol gate on docker01

Use the root Dockerfile directly from GitHub:

```sh
docker build --target compatibility -t sparlatorium-compat \
  'https://github.com/stefanmd023/sparlatorium.git#development'
mkdir -p /data/sparlatorium-compat
docker run --rm --network host \
  -e PROBE_STRICT=1 \
  -v /data/sparlatorium-compat:/out \
  sparlatorium-compat python3 probe_phonon.py
```

The probe uses 8581/8582/8583 (OpenAI) and 10201/10202/10203 (Wyoming), default
voice, English/Italian/Korean and mixed-language samples. The output folder
contains `results.json`, audio and timing artifacts. Strict mode treats
experimental failures as failures. Listen to the samples: an HTTP 200 and a WAV
file do not establish that an engine honored a requested language or voice.

## Verification record (2027-01-02)

- Strict live transport gate: 48/48 cases passed on docker01
  (`/data/sparlatorium-compat/probe-14i684pk`, operator-reported).
- Native application candidate: 13 Blood unit tests, native adapter fixture,
  React typecheck/build, six application/browser-cache tests, and CI's
  compatibility and runtime smoke gates passed.
- Native API regression: both protocols, dynamic multilingual routes,
  mixed dialogue, mock LLM validation, persisted projects/recordings, byte
  ranges/HEAD, authenticated health check, origin/host checks, job saturation,
  graceful shutdown and interrupted recording recovery.
- Live application acceptance: operator reported everything working on
  docker01; the standard deployment now targets port 8090. The optional
  LLM endpoint's individual model behavior and comparative performance should
  still be verified per deployment.

The compiler and first-party packages are pinned to 0.0.30. Blood TLS and
cryptography remain unaudited; target is trusted LAN HTTP. See
[deployment instructions](../DEVELOPMENT.md) for standard Portainer setup and
the fresh-data upgrade path.
