# Sparlatorium — Technical Design

**Status:** Active development preview. Implemented capabilities and remaining roadmap are distinguished below.  
**Date:** 2027-01-02 (native Blood backend)

## 1. Goals and principles

Sparlatorium is a self-hosted, engine-agnostic speech experimentation and audio production platform. It discovers and tests text-to-speech (TTS) services, compares voices and models, builds multilingual dialogues, optionally drafts scripts with an LLM, mixes audio and exports reproducible projects.

- Phonon first, not Phonon only. OpenAI-compatible speech is primary, Wyoming secondary, native Phonon inference optional.
- No hardcoded list of synthesis languages, providers, voices, models or characters. English is initially the UI language only.
- Discover actual capabilities; offer administrator-supplied metadata and voice lists when discovery is unavailable.
- Unsupported or ignored parameters must never masquerade as working controls. Experimental combinations are explicit.
- Existing production TTS containers remain unchanged. No mandatory external service, telemetry, database server or GPU.
- Preserve the repository's source-available license. Dependencies, voices and model assets retain their own licenses.

## 2. User experience

| View | Responsibility |
| --- | --- |
| Playground | Text/segment editor, synthesis controls, playback, download and metrics |
| Dialogue Studio | Character cast, edited script, takes, timeline, mix and export |
| Compare | Side-by-side model, voice, protocol and parameter experiments |
| Voices | Searchable catalogues, favorites, preview, ratings and reusable profiles |
| Native Lab | Optional direct Phonon inference and advanced controls |
| Projects | Saved recordings, scripts, revisions, import/export |
| Settings | Providers, LLM connections, storage, defaults, diagnostics |

The current responsive dark workbench is implemented; light theme, expanded accessibility review, and advanced timeline remain planned. Application chrome is initially English; synthesis languages derive from language tags and provider data, not a fixed flag selector.

### Playground

```text
Sparlatorium | Playground | Dialogue Studio | Compare | Voices | Projects | Settings
+---------------------------------------------------+------------------------------+
| Text editor / optional segment editor             | Provider         [select]   |
| Paste, edit, import text, choose a preset          | Protocol         [select]   |
| Segments: text | language | voice/model override  | Model            [select]   |
|                                                   | Voice            [search]   |
| Generate / cancel / regenerate                    | Language         [select]   |
|                                                   | Routing mode     [select]   |
| Waveform, seek, playback, download                | Output format    [select]   |
| Generation metrics and execution details          | Advanced (capability-aware)  |
+---------------------------------------------------+------------------------------+
```

Synthesis settings and playback/postprocessing settings are distinct. Playback speed is not represented as native speaking rate. Provider-dependent text limits are visible; long inputs can be chunked with an editable plan. Allow presets, individual segment regeneration, streaming when supported, error details and prior takes.

### Dialogue Studio

A reusable character has a name, personality, default provider/model/voice, language and supported settings, with optional per-language voice mappings. Lines can override character defaults.

```text
Project title | Save | Generate all | Render mix | Export
Cast: Sofia [profile] | Marco [profile] | + Add character
----------------------------------------------------------------------
[drag] Sofia [language] [provider/voice override] [play] [regenerate]
       Editable dialogue text                     [gap / offset / gain]
[drag] Marco [language] [provider/voice override] [play] [regenerate]
       Editable dialogue text                     [gap / offset / gain]
+ Add line | Import script | Generate draft with LLM (optional)
----------------------------------------------------------------------
Timeline: character tracks, clip placements, gaps, overlaps, effects
```

- Edit, duplicate, reorder, disable and remove lines; arbitrary characters subject to resource limits.
- Preview a voice/line; generate missing or selected lines; cancel batches; retain prior takes.
- Regenerate only stale/selected takes. Mark takes stale when effective synthesis settings or text change.
- Preserve partial successes and retry failures.
- Non-destructive timeline with per-line delay, trim, fade, gain, overlaps and uploaded audio on additional tracks.
- Editable LLM drafts require review before speech generation.
- Mixdown, individual lines and separate time-aligned character stems.

### Compare and voice library

Create a comparison matrix using a common text, configurable voices/models/providers/protocols, language/settings and repeat count. Use bounded concurrency; store raw results, errors and subjective user ratings separately. Same-named voices on different providers remain distinct.

Metrics: request-to-first-audio latency when observable, end-to-end generation time, audio duration, real-time factor (generation wall time / audio duration; lower means faster), size and output properties. Identify unavailable timings and network-inclusive vs native processing time.

## 3. Architecture

```mermaid
flowchart TD
    UI[React web UI] --> API[Blood 0.0.30 native web server]
    API --> DB[(SQLite metadata)]
    API --> FS[(Persistent assets)]
    API --> JOB[Bounded generation jobs]
    JOB --> ROUTE[Validated route and adapter selection]
    ROUTE --> BLOOD[In-process Blood adapters]
    BLOOD --> HTTP[OpenAI-compatible TTS adapter]
    BLOOD --> WY[Wyoming adapter]
    HTTP --> PH[Phonon extension]
    ROUTE --> NAT[Optional native adapter]
    NAT --> NW[Native Phonon worker]
    HTTP --> END[Existing speech endpoints]
    WY --> END
    JOB --> MIX[Native Blood PCM/WAV processing]
    MIX --> FS
    API --> LLM[Optional configured LLM]
```

Implemented stack and planned extensions:
- React + TypeScript + Vite; responsive UI, browser WAV playback, voice auditions with bounded in-memory caching. Waveform/timeline visualization remains planned.
- Blood 0.0.30 for the entire backend: native HTTP server, validation, discovery, SQLite, native audio processing, OpenAI/Wyoming protocol transport and optional local LLM requests. React remains a static browser client. The previous Node gateway is retained only in Git history.
- SQLite (Blood sql.sqlite) and filesystem WAV assets. Formal migrations/backup tooling remain future work; no mandatory Redis or external database.
- Blood normalizes source audio to 24 kHz mono PCM WAV and concatenates mixes without invoking FFmpeg. Raw-source retention, loudness normalization, richer mixing and additional export formats are planned.
- Multi-stage Docker build; frontend served by backend on same origin, optional separately built native worker.
- GitHub Actions runs type checking and integration/unit tests, builds the Linux amd64 Docker image and publishes tested development tags to `ghcr.io/stefanmd023/sparlatorium`. Stable tagged releases and multi-platform CI remain planned.

Pin tested dependency versions; review licenses before selecting dependencies. CPU-first; amd64/arm64 builds where supported. Exact UI and waveform libraries and native runtime package are implementation decisions.

## 4. Dynamic provider architecture

A provider is a logical user-configured engine/instance, with one or more protocol connections. A connection is an HTTP base URL, Wyoming TCP host/port or native worker URL. A model and voice use stable scoped identities and provider identifiers, not globally unique display names. Capabilities carry provenance: discovered, adapter-defined, manually configured, experimental or unknown.

Current: administrator-managed provider configuration from a mounted JSON file or environment at startup. In-browser add/edit/remove without restart is planned. Refresh discovery independently; two protocols on one provider need not offer identical settings or voices. Offline providers must not make saved projects unreadable.

Adapter interface:
- `probe(connection)`: status, version if observable, diagnostics and capability metadata.
- `discover_models(connection)`: identities and advertised metadata (or unavailable).
- `discover_voices(connection, model?)`: identities, languages, display metadata and provenance.
- `describe_capabilities(connection, model?)`: supported operations, typed parameter descriptors, text limits, formats, streaming and cancellation semantics.
- `synthesize(connection, request)`: audio/stream, timings, effective parameters and provider errors.
- Optional methods for supported extra operations. No arbitrary user code execution through adapters.

Parameter descriptors define key, data type, accepted choices/range, default, description, scope (request, deployment, playback, postprocessing), and experimental status. Both UI and API validate. Unknown support is distinct from unsupported. Show explicit errors for invalid settings; never silently ignore a requested option.

### OpenAI-compatible (primary)

Use configured base URL, optional authentication header, timeout and request-size limits. POST /audio/speech relative to API base (normally /v1). Support applicable input, model, voice, format, speed and instructions fields only according to capabilities. Generic voice discovery is not standardized; attempt supported discovery and supply manual lists when needed. Record streaming timings when meaningful; handle truncated responses. Raw request/response inspection must redact credentials and bound logs.

### Phonon specialised extension

Extend HTTP with /v1/models and /v1/audio/voices discovery, aliases, formats and the nonstandard per-request language normalization field on compatible releases. Normalization is not proof of multilingual speech support. Phonon may reject speed or accept and ignore it; instructions/model fields may be ignored depending on the release. Never expose unsupported native style/speed controls as effective. Do not modify production server startup configuration. Validate against installed endpoint versions.

### Wyoming (secondary)

Implement TCP event stream, describe/info voice/language discovery, supported synthesis requests and audio chunk assembly using advertised PCM properties. Convert to playable WAV. Handle disconnect/cancellation and errors. Wyoming does not inherit HTTP language or voice capabilities.

### Example deployment (not hardcoded defaults)

| Provider | Default language | Published HTTP port | Published Wyoming port |
| --- | --- | ---: | ---: |
| phonon | English | 8581 | 10201 |
| phononIT | Italian | 8582 | 10202 |
| phononKO | Korean | 8583 | 10203 |

These are Stefan's initial mappings. A Docker host's LAN IP uses published ports; a shared Docker network uses actual service DNS names and container-side listening ports, which may differ. Do not assume these names or ports are reachable or required.

## 5. Languages and voices

Represent speech language tags as strings using BCP 47 where applicable; retain raw provider tags and separate display labels. UI locale, advertised model languages, advertised voice languages and language normalization are distinct. Unknown is not English.

Modes:
1. **Fixed:** explicit provider/model/voice with optional supported language normalization override.
2. **Automatic:** local detection or user-marked language segments, configured per-language routes and character voice mappings. Display planned routes with editable segments before generation. Low-confidence, short or ambiguous/mixed text can be manually corrected. Unmapped languages prompt for a route; no silent English fallback.
3. **Experimental:** explicitly select cross-language model/voice/normalization combinations when accepted by the protocol; warn that pronunciation may be incorrect and save exact settings.

Use a replaceable local detection implementation and test mixed-script, short and code-switched inputs. Allow manual split/merge, pinned routes and foreign names/phrases. For segment-by-segment multilingual synthesis, join audio with configurable gaps and smoothing; prosody may change at boundaries. Never claim a language override makes a monolingual model genuinely multilingual.

Phonon embeddings may be portable across checkpoints when technically compatible and loaded on each runtime. Explicitly map the same voice/character across languages rather than automatically treating names as equivalent. When no mapping exists, choose a voice or configured fallback. Voice cloning/design is not a mandatory feature; later consider authorized voice import.

## 6. Native Lab (optional)

Separate worker deployed via optional Compose profile. No worker, GPU, downloads or native credentials needed for standard mode. Use upstream Phonon ptts runtime (native binary or supported API) with an internal request interface. Begin CPU-first; measure CLI-per-request overhead and consider persistent workers only if supported and justified.

- Discover mounted checkpoints/config metadata, voices, and model-supported conditions.
- Mount original models and voice files read-only, with separate writable cache. Never package gated weights or credentials in images. Any later downloads require opt-in and authorized credentials.
- Expose actual per-model controls: checkpoint/revision, quantization, runtime device, threads, normalization, gain, duration_delta and additional conditioners if implemented. No invented emotion/pitch/temperature sliders. Distinguish model-native duration from postprocessing time stretch.
- For CLI execution, validated allowlisted argument arrays, no user-generated shell commands, filesystem path allowlist, timeouts, resource/job bounds, cancellation and output validation. No arbitrary executable/flag injection, broad filesystem privileges or Docker socket.
- The worker loads weights independently, consuming additional RAM/VRAM; never modify/restart production TTS containers. Compare native results with HTTP and Wyoming through the same project.
- Validate installed runtime and selected model before exposing each option. Native package and checkpoint conditioner integration remain milestone-specific decisions.

## 7. Optional LLM script assistant

**Implemented in the development preview:** one administrator-configured local OpenAI-compatible chat endpoint (Ollama, LM Studio, compatible services). Configure `SPARLATORIUM_LLM_URL` (private IPv4 HTTP base ending in `/v1`), optional `SPARLATORIUM_LLM_MODEL` (manual fallback), and optional `SPARLATORIUM_LLM_API_KEY` (server-side bearer token). If disabled or unreachable, manual scripts continue to work. Candidate LLM models are discovered via GET /models. In-browser endpoint administration, multiple LLM profiles, authenticated HTTPS, and additional generation controls remain planned.

### Implemented drafting workflow

```text
Dialogue Studio / Cast
  Character profile (name, personality, default voice)
AI conversation draft
  LLM model [discovered]        Turns [2–30]
  Premise, tone, humour and instructions [editable text]
  Available languages [discovered model/voice routes]
  Speaker A: language → exact provider / protocol / model / voice
  Speaker B: language → exact provider / protocol / model / voice
  Generate draft → Review editable lines → Append or replace script
Script
  Each accepted line retains its explicit voice route
  Generate missing/stale lines → Review takes → Render sequence
```

- OpenAI routes come from discovered or administrator-configured model languages with compatible voice metadata. Unknown voice-language metadata remains explicitly labeled. Generic OpenAI language overrides are not invented. Wyoming-only routes derive from the voice language metadata; a paired Phonon checkpoint's declared model languages constrain its automatic Wyoming routes.
- Every character has one explicit allowed route per selected language. A current profile is preselected only when it exactly matches a unique route; names that happen to match across providers are not silently mapped. The union of these routes supplies draft language options; no hardcoded language list. Single-language drafts, different languages per character, and code-switching between lines use the same flow.
- The LLM receives only the premise, desired turns, character IDs, names, personalities and allowed language tags. It never receives TTS URLs, credentials or arbitrary execution controls. The server validates a JSON response `{"lines":[{"character_id":"existing-id","language":"allowed-tag","text":"spoken text"}]}`, then resolves the selected route itself. Invalid IDs/languages, malformed JSON and oversized outputs are rejected rather than silently rerouted. Language tags are not a guarantee of speech intelligibility or automatic verification of the generated text.
- The returned draft is editable and not persisted until accepted and the project saved. Append or explicitly confirm replacement of existing script lines. No automatic TTS or audio generation occurs during drafting. An LLM can use fewer turns than requested if its structured output is otherwise valid; empty/oversized drafts are rejected.
- One active draft, bounded input/response sizes and 90-second generation timeout; prompts and raw responses are not stored separately. Only accepted character settings and lines enter project persistence. Experimental out-of-catalogue language combinations remain a manual Playground workflow in this version.

Planned: continuation/rewrite/expand selected dialogue, automatic language detection and editable routing for arbitrary text, optional richer stage directions and pacing, duration estimate, model-specific generation controls, multiple configured LLM connections. Never transmit provider credentials or repository source code automatically.

## 8. Persistence and reproducibility

Suggested entities: Provider, Connection, Model, Voice, CapabilitySnapshot, LanguageRoute, CharacterProfile, Project, ProjectRevision, ScriptLine, ClipPlacement, AudioAsset, Take, GenerationRequest, GenerationResult, Job, Measurement, Rating, Preset, LLMProvider and Export.

Use stable IDs and retain raw provider identifiers plus normalized display metadata. Store engine/protocol, endpoint ID, model/voice IDs, language decision, actual request parameters, adapter/runtime version if known, timestamps and audio format. Retain capability snapshots for old takes. Never include API keys in request manifests or exports. Hash assets and reference reusable recordings rather than duplicating unnecessarily.

```text
/data/
  db/sparlatorium.sqlite3
  assets/raw/
  assets/working/
  assets/rendered/
  exports/
  cache/
  tmp/
```

State survives replacement. Temporary files can be cleaned after jobs; retained projects/recordings are deleted deliberately. Backup/restore: consistent SQLite snapshot plus assets and separately protected config. Do not rely on browser storage for project durability.

## 9. Audio production and export

Use decoded working PCM streams and configurable sample rate/channel layout. Keep original assets unmodified. Apply gain, loudness normalization, fades, silence, overlap, timing and imported audio non-destructively. Make final loudness target/clipping behavior explicit. Preview/export must represent the same timeline; do not promise sample-accurate browser preview without verification.

Export:
- Individual generated take or line (original format; WAV, MP3, FLAC, Opus/Ogg when encoders available).
- Final conversation mix, aligned character stems and individual line files.
- Plain-text script; schema-versioned project/script JSON; CSV/JSON benchmark metrics.
- SRT/VTT using actual rendered line/clip timings. Overlapping speakers may require distinct tracks or an explicit merge policy; no fabricated word-level alignment.
- Portable ZIP project with metadata, scripts, recording assets, manifest and checksums; no API keys, bearer tokens or native model weights by default.

Import versioned project ZIP/JSON with schema validation, safe filenames, asset hash checks, bounded compressed/decompressed size and path traversal protection. Resolve missing providers/voices interactively. Audio exports playable independently of Sparlatorium.

## 10. Deployment and security

One main Docker service, optional native worker in a Compose profile. Main service configurable LAN-published web port (8090 by default), persistent bind mount or volume at /data, LAN or shared Docker network access, non-root execution, health check, configurable CPU/memory and job limits. Native worker stays on private container network, without a public port. Ready status must not require every configured provider online.

Target trusted home/LAN users. The optional local LLM is administrator-configured, accepts only the configured private IPv4 HTTP base URL, rejects redirects, bounds response size and runs with a server-side optional bearer credential. Do not expose unauthenticated inference or application publicly. Provide optional access protection suitable for reverse proxy deployment; protect configuration and generation endpoints from unauthorized clients. Backend proxies only registered administrator-configured upstream endpoints, not arbitrary request URLs. Constrain schemes, host/port, redirect and DNS behavior; guard against cloud metadata/file access and unrelated credentials while allowing deliberate LAN endpoints. Keep credentials server-side with restrictive permissions or environment/secret-file references; redact logs. Same-origin APIs and appropriate CSRF protection for state changes. Validate uploads/downloads and archives; bound resource use. No telemetry or mandatory external internet.

Review dependency licensing before distribution, especially native runtime dependencies and optional model assets. Do not redistribute restricted/gated models merely because they are locally mounted.

## 11. Implementation sequence and acceptance gates

**Current status:** M1 core playground and M2 HTTP/Wyoming discovery/synthesis are implemented and have passed live Phonon protocol probes. M3 basic dialogue/project/WAV workflow and constrained LLM drafting are implemented; the native application passed operator-reported live acceptance; individual real LLM models should still be smoke-tested. Comparison lab, favorites, arbitrary text routing, advanced timeline, native model worker and portable exports remain planned. M5 development Docker CI/GHCR publishing is working; production hardening and tagged releases remain open.

Documentation-first. Each milestone delivers tested functionality and does not advertise unimplemented options.

**M1: OpenAI-compatible playground.** Main container, data persistence, application shell, provider administration, model/voice discovery/manual fallback, Phonon extension, generation/playback/download, history and metrics. Test HTTP failures, missing endpoints, limits, unsupported options, persistence and actual target endpoints when accessible.

**M2: Wyoming and multilingual routing.** Wyoming PCM/voice discovery, capability matrix, editable routing, experimental mode, comparisons and voice favorites. Test Wyoming event flow, correct WAV headers, independent metadata, offline endpoints, mixed scripts, unknown languages and no silent fallbacks.

**M3: Dialogue Studio and exports.** Cast/script editing, optional LLM drafts, per-line takes/caching, mixing, project persistence and portable project import/export. Test cross-provider dialogues, regeneration, cancellation/partial jobs, gain/timing/overlap, export formats, round-trip import, secret redaction, malicious archives.

**M4: Native Lab.** Optional isolated runtime, validated supported settings, mounted model/voice handling and benchmarking. Test worker-disabled deployment, invalid settings, timeout/cancellation, safe execution and real checkpoint smoke tests where legally available.

**M5: Release hardening.** CI, dependency review, migration/backup tests, Compose documentation and multi-platform builds as supported. Publish tagged GHCR images after acceptance tests; distinguish verified vs unverified integrations and documented limits.

## 12. Open decisions

- Waveform/advanced timeline library and dependency review (React/TypeScript/Vite are already in use).
- Additional deployments and endpoints; Stefan's three Phonon 0.10.2 instances passed live HTTP/Wyoming transport probes.
- Native worker implementation and model path conventions based on upstream capabilities and host resources.
- Default job limits, retention and authentication configuration before release.
- Verify language override behavior and voice portability experimentally, not by assumption.
- Performance goals after baseline measurements on target host.

## References

Upstream documentation consulted during design; validate against deployed releases:
- [Gradium Phonon guide](https://docs.gradium.ai/guides/phonon)
- [OpenAI-compatible server and Wyoming integration](https://github.com/gradium-ai/xn-ptts/blob/main/ptts-openai-server/README.md)
- [Native CLI options](https://github.com/gradium-ai/xn-ptts/blob/main/docs/cli.md)
- [WebSocket server](https://github.com/gradium-ai/xn-ptts/blob/main/ptts-ws-server/README.md)
- [Italian model card](https://huggingface.co/gradium/phonon-40m-it)
- [Korean model card](https://huggingface.co/gradium/phonon-40m-ko)

WebSocket integration is a future adapter candidate, not an initial requirement.
