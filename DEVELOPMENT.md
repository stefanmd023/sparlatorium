# Sparlatorium — development preview

Blood is the primary backend of the active development preview. The experimental deployment has been superseded; it is not a separate release channel.

## Deploy with Portainer (recommended)

The development workflow publishes `ghcr.io/stefanmd023/sparlatorium:dev` and a commit-specific `dev-<12-character-sha>` tag only after compatibility, application regression and runtime smoke checks pass. The image is currently built for Linux amd64. Use the commit-specific tag if you want to pin a tested build. No local image compilation is necessary.

On docker01, prepare the persistent data directory:

```sh
mkdir -p /data/sparlatorium
chown 10001:10001 /data/sparlatorium
```

In Portainer, create a standalone Docker stack named `sparlatorium` using the Git repository URL `https://github.com/stefanmd023/sparlatorium.git`, reference `refs/heads/development`, and Compose path [portainer-compose.yaml](portainer-compose.yaml). For an existing repository-backed Sparlatorium stack, use the same reference and pull/redeploy after CI publishes the new image. The sample explicitly names the three Phonon instances and their published ports. The provider configuration is supplied by the stack environment; no providers.json file is needed for this Git-backed stack. Edit the Compose provider list if your endpoints change. Optionally enter `SPARLATORIUM_PASSWORD` as a stack environment variable; sign in as `studio` with that password. Use only a trusted LAN or an authenticated TLS reverse proxy.

A newly published personal GHCR package is private by default. Pull it using configured registry credentials in Portainer, or choose to make the package public in GitHub **Package settings** (this is irreversible). Once public, the image can be pulled anonymously.

After deployment open `http://<docker01-LAN-IP>:8090`. Use Portainer's pull-and-redeploy option for updates. The bind mount persists the SQLite database and audio.

## Upgrade from the previous Node or experimental Blood stack

Wait for the development workflow to publish the tested `dev` image. Stop the old
Sparlatorium stack before replacing its data directory or redeploying, and stop/remove
the experimental Blood stack if still running. Neither stack owns the Phonon engines.

The native backend has not been tested with the old Node database. For a fresh
installation, preserve the old directory as a backup (choose an unused backup name):

```sh
mv /data/sparlatorium /data/sparlatorium-before-blood
mkdir -p /data/sparlatorium
chown 10001:10001 /data/sparlatorium
```

If there is no existing directory, skip the rename. Do not copy the old database
into the fresh directory. The old experimental directory `/data/sparlatorium-blood`
is separate; remove it only if its recordings and projects are no longer needed.
Re-deploy `development` with `portainer-compose.yaml`. The service listens on 8090
and uses the standard data mount. No Phonon instances need changing.

## Alternative: build locally from source

Clone the development branch, then prepare the external data directory. The supplied provider file is an example of Stefan's three local Phonon instances, not a built-in default.

```sh
git clone --branch development https://github.com/stefanmd023/sparlatorium.git sparlatorium
cd sparlatorium
mkdir -p /data/sparlatorium
# Create the config only if it does not exist.
test -f /data/sparlatorium/providers.json || cp providers.example.json /data/sparlatorium/providers.json
chown 10001:10001 /data/sparlatorium /data/sparlatorium/providers.json
docker compose up -d --build
```

Open `http://<docker-host-LAN-IP>:8090`. Compose uses Linux host networking, so the existing published Phonon ports must be accessible from the Docker host's loopback interface. Change the URLs in providers.json to the actual private IPv4 endpoints if needed, then restart. No production Phonon container is changed. The configuration is read from the file or an optional JSON environment variable SPARLATORIUM_PROVIDERS, which takes precedence. Manual model, voice and language lists can be added as `manualModels`, `manualVoices` and `manualLanguages` arrays. For generic OpenAI-compatible endpoints set `kind: "generic"`; this preview supports unauthenticated private IPv4 HTTP only and expects WAV from generic providers. It does not expose arbitrary URLs in the web API.

The optional environment variable SPARLATORIUM_PASSWORD enables HTTP Basic authentication (username `studio`). Use a private LAN or TLS reverse proxy, never expose directly to the internet. Set SPARLATORIUM_PUBLIC_HOST to the exact externally visible hostname including port if necessary; LAN IPv4 or localhost works without this. No TLS termination is implemented in the app. No telemetry or mandatory external services are used. The optional local LLM may use a server-side bearer key. The runtime has no compiler; it is non-root and runs only the compiled Blood executable and static frontend, with the system C runtime. Builds fetch pinned Blood and npm dependencies; models are never redistributed.

## Optional local LLM drafting

Add these stack environment variables in Portainer (both Compose files forward them):

| Variable | Value |
| --- | --- |
| `SPARLATORIUM_LLM_URL` | Local private IPv4 OpenAI-compatible base URL, e.g. `http://192.168.1.50:11434/v1` for Ollama or `http://192.168.1.50:1234/v1` for LM Studio; replace the example address with your actual host |
| `SPARLATORIUM_LLM_MODEL` | Optional model identifier if discovery is unavailable |
| `SPARLATORIUM_LLM_API_KEY` | Optional local endpoint bearer key; keep it in stack environment, never in the repository |

Redeploy, open **Dialogue**, add characters and personalities, then open **AI conversation draft**. Choose an LLM model and a concrete voice route for each language each character is allowed to speak. All language choices come from TTS discovery (not LLM claims). Enter the premise and turn count, generate and edit the draft, then append or replace the script. Only generate speech after reviewing. The LLM may return fewer than the requested turns; it cannot invent character IDs or route languages. Spoken language quality is not automatically verified. Requests have a 90-second draft timeout; only one draft runs at a time. No audio is generated or saved during drafting; save the project to retain accepted lines and selected language routes.

## Implemented

- React/TypeScript responsive interface, OpenAI and Wyoming discovery with separately recorded metadata. No hardcoded language, provider, or voice catalog.
- Dynamic model selection; language and voice lists with experimental freeform overrides. OpenAI voice languages are hints from same-named Wyoming voices on the same configured instance, not proof of identity.
- In-process synthesis through Blood (HTTP streaming and Wyoming binary frames), without spawning subprocesses or FFmpeg. Audio is buffered/exported as normalized PCM WAV 24 kHz mono; the UI plays completed recordings. Timing includes transport overhead; not benchmark-grade native inference time.
- Dialogue cast, per-line override, reorder/remove, regenerate, stale detection, sequence mixdown, saved project JSON and plain text script export. Original takes and generated mixes remain discoverable as independent WAV recordings. Dialogue projects persist in SQLite alongside recording metadata and filesystem audio.
- Optional local OpenAI-compatible LLM drafting with advertised TTS language/voice routes, character personalities, editable drafts and server-side assignment of synthesis settings. Mocked multilingual drafting and invalid ID/language rejection tested.
- Searchable voice library with dynamic advertised-language, provider and protocol filters. Click a voice card to audition custom text (temporary WAV; never added to recording history). Repeated auditions with identical provider, protocol, model, voice, language, and sentence use a browser-memory LRU cache (64 MiB, at most 512 entries). Editing the audition sentence, refreshing provider discovery, or reloading the page clears it; outdated in-flight audio is discarded. No audition files persist on disk; use the separate ↗ action to open that voice in the Playground. Model languages are distinct from voice language tags. History, diagnostics and manual host-managed provider configuration. SQLite state and WAV survive container replacement. Backup /data while stopped. Individual and bulk recording deletion remove WAV files and clear corresponding takes in saved dialogues; scripts and character profiles are preserved. Deletion is blocked while audio generation is running.
- Job bounds: two generation slots, 4,096 characters/request, 32 MiB transfer cap, 85s Blood timeout, 180s decoded duration, at most 50 mix inputs, 1,000 retained recordings. Generation is sequential per dialogue batch. Discovery can be refreshed; provider errors are visible. Failed batches preserve already-created takes.

## Architecture and limitations

Blood 0.0.30 implements all backend application logic in a single native executable: the HTTP server and static files, bounded workers, provider discovery, TTS, WAV conversion and mixdown, SQLite persistence, and local LLM drafting. The React/TypeScript frontend is bundled locally without CDN dependencies. Node and Python remain only in the build and automated test stages. The runtime has no Node, FFmpeg, Python or compiler. Recording changes are serialized; a pending-file rename and startup recovery reconcile interrupted deletes and uncommitted WAVs.
The implementation uses a young compiler and is designed for a trusted private LAN over HTTP, not direct internet exposure. Native library TLS and cryptography are unaudited; HTTPS termination is out of scope. The previous Node-based backend is superseded. Importing its old SQLite data has not been validated; start with a fresh data directory if retiring that deployment.

Current limits: no live browser audio streaming, no cancellation UI, no automatic language detection/routing for arbitrary text, no generic TLS/authenticated provider, no in-browser provider administration, no compare matrix, no native model worker, no advanced timeline or portable ZIP project import, no MP3/FLAC/stem export. These are future milestones, not inert controls. Project JSON export includes script/take metadata, not audio bytes. Download WAVs separately. Native rate/instructions controls are not exposed because they are not validated on these Phonon endpoints.

## Verification

Run the integration image (mock HTTP and Wyoming servers, actual Blood executable, no Phonon needed):

```sh
docker build --target test -t sparlatorium-test .
docker run --rm --network none sparlatorium-test
```

The test checks discovery, binary synthesis, WAV playback data, mixing, project/recording restart persistence, multilingual discovery, ephemeral voice previews, single and bulk deletion with project-reference cleanup, invalid providers/languages, cross-origin rejection, local mock LLM discovery and multilingual validated draft routing (without generating audio). The native test also exercises HTTP Basic authentication, pre-body origin/host checks, malformed and oversized JSON, byte ranges including HEAD, job limits, parallel LLM rejection and interrupted recording recovery. CI builds the test and production images. The first live protocol test succeeded on all 48 checks against the three real Phonon instances, independently of this web app. The operator confirmed the live Blood application worked on 2027-01-02. Validate each actual optional LLM endpoint independently; the automated draft tests use a mock service.

Audition cache unit tests also cover exact cache-key identity, repeated clicks, invalidation of in-flight renders, failed render recovery, and bounded least-recently-used eviction.
