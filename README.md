# Sparlatorium

Self-hosted speech experimentation and multilingual dialogue production, with an engine-agnostic design. Phonon first; OpenAI-compatible TTS and Wyoming supported.

## What works today

- **Playground:** discover models, voices and language capabilities; choose explicit experimental combinations; synthesize, listen, measure and download WAV.
- **Voice library:** search by language, provider or protocol, audition custom text, instant replay from a bounded session cache, and jump to the Playground.
- **Dialogue Studio:** manage character profiles and individual voice assignments; edit, reorder and regenerate lines; render a sequential conversation mix.
- **Optional AI drafting:** connect a local OpenAI-compatible LLM; configure per-character languages using actual discovered TTS voice routes; review, edit and accept multilingual dialogue before synthesis.
- **Recordings and projects:** persistent SQLite metadata and WAV files, individual/bulk recording deletion, JSON project metadata and plain-script exports.

No hardcoded language or voice catalogue; no cloud dependency for normal operation. Existing TTS services remain unchanged.

## Docker / Portainer

Development image: `ghcr.io/stefanmd023/sparlatorium:dev` (Linux amd64). Blood is now the primary backend; images are published from `development` only after compatibility, application and runtime checks pass.

- [Portainer deployment and endpoint configuration](DEVELOPMENT.md#deploy-with-portainer-recommended)
- [Repository source-build Compose](compose.yaml)
- [Optional local LLM setup](DEVELOPMENT.md#optional-local-llm-drafting)

The standard deployment uses web port 8090 and the `/data/sparlatorium` bind mount. Configure speech endpoints for your own host; the provided [example](providers.example.json) is not a built-in engine list. Keep the app on a trusted LAN or behind TLS and access protection. Persist `/data` for projects and recordings.

## Architecture and project status

React + TypeScript + Vite frontend, served by a single native Blood 0.0.30 backend. Blood handles HTTP, OpenAI/Wyoming transport, SQLite, WAV normalization/mixing, recording and project persistence, and optional LLM drafting. Node and Python are build/test tools only; the Debian runtime contains no Node, Python, FFmpeg or Blood compiler. The Blood experiment passed live transport tests on all three original Phonon instances. Optional local LLM drafting has mock integration coverage; validate each real LLM endpoint and model in its own deployment.

[Technical design and roadmap](DESIGN.md) · [Development and verification](DEVELOPMENT.md) · [Native backend and verification](backend/README.md)

Development preview, not a stable release. Comparison Lab, advanced timeline, automatic language detection for arbitrary text, native Phonon inference, and further export formats remain planned. The native backend passed the Docker gates and the operator’s live acceptance test on 2027-01-02.

## License

Sparlatorium is source-available under the [Sparlatorium Source-Available License (MIT-derived)](LICENSE). Ordinary use, modification, and redistribution are permitted subject to the license conditions, which exclude Anthropic and restrict submission or use of the project's code with Claude models and services.

This is a custom license, not the standard MIT License or an OSI-approved open-source license. See [LICENSE](LICENSE) for the complete terms.
