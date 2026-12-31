FROM debian:trixie-slim
ARG BLOOD_VERSION=0.0.27
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl git clang lld python3 ffmpeg && rm -rf /var/lib/apt/lists/*
RUN curl -fsSL https://blood-lang.org/install.sh -o /tmp/install-blood.sh && sh /tmp/install-blood.sh --version "$BLOOD_VERSION" --root /opt/blood --no-default && rm /tmp/install-blood.sh
ENV PATH=/opt/blood/toolchains/v0.0.27:$PATH BLOOD_TOOLCHAIN=local BLOOD_CPU=generic
WORKDIR /app
COPY package.blood package.lock main.blood live.blood mock_services.py probe_phonon.py run_fixture.sh ./
RUN blood pkg fetch && blood check && blood build poc.main -o /usr/local/bin/sparlatorium-blood-poc && blood build poc.live.main -o /usr/local/bin/sparlatorium-blood-live
RUN useradd --system --create-home --uid 10001 poc && chown -R poc:poc /app
USER poc
CMD ["sh", "run_fixture.sh"]
