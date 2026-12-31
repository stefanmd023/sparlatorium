# Sparlatorium

A self-hosted, engine-agnostic TTS playground for voice experimentation, multilingual dialogue creation, benchmarking and audio production.

## Development preview

The first runnable build is on the development branch. It includes a voice playground, dynamic discovery, dialogue editor, WAV recordings/mixdown and persisted projects. See [DEVELOPMENT.md](DEVELOPMENT.md) for Docker setup, tests, current scope and limitations.

The [original design](DESIGN.md) remains the product roadmap. The [Blood experiment](experiments/blood-poc/README.md) established the transport implementation; the preview uses Blood for speech transport and a transitional Node web gateway.

## License

Sparlatorium is source-available under the [Sparlatorium Source-Available License (MIT-derived)](LICENSE). Ordinary use, modification, and redistribution are permitted subject to the license conditions, which exclude Anthropic and restrict submission or use of the project's code with Claude models and services.

This is a custom license, not the standard MIT License or an OSI-approved open-source license. See [LICENSE](LICENSE) for the complete terms.
