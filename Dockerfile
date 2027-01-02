FROM debian:trixie-slim AS blood-build
ARG BLOOD_VERSION=0.0.30
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl git clang lld && rm -rf /var/lib/apt/lists/*
RUN curl -fsSL https://blood-lang.org/install.sh -o /tmp/install-blood.sh && sh /tmp/install-blood.sh --version "$BLOOD_VERSION" --root /opt/blood --no-default && rm /tmp/install-blood.sh
ENV PATH=/opt/blood/toolchains/v0.0.30:$PATH BLOOD_TOOLCHAIN=local BLOOD_CPU=generic
WORKDIR /blood
COPY backend/*.blood backend/package.lock ./
RUN blood pkg fetch && blood check && blood test && blood build poc.live.main -o /sparlatorium-blood-live

FROM blood-build AS studio-build
RUN blood build poc.studio.main -o /sparlatorium-blood

FROM blood-build AS compatibility-build
RUN blood build poc.main -o /sparlatorium-blood-poc && blood build poc.compat.main -o /sparlatorium-blood-compat && blood build poc.nativecheck.main -o /sparlatorium-blood-nativecheck

FROM debian:trixie-slim AS compatibility
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg python3 ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=compatibility-build /sparlatorium-blood-live /sparlatorium-blood-poc /sparlatorium-blood-compat /sparlatorium-blood-nativecheck /usr/local/bin/
COPY experiments/blood-poc/mock_services.py experiments/blood-poc/probe_phonon.py experiments/blood-poc/run_fixture.sh ./
COPY backend/tests/compatibility.py backend/tests/nativecheck.sh ./
CMD ["sh", "-c", "sh run_fixture.sh && python3 compatibility.py && sh nativecheck.sh"]

FROM node:24-trixie-slim AS web-build
WORKDIR /app
COPY app/package.json app/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY app/index.html app/tsconfig.json ./
COPY app/src ./src
RUN npm run typecheck && npm run build

FROM debian:trixie-slim AS runtime
RUN groupadd --gid 10001 studio && useradd --uid 10001 --gid 10001 --system studio && mkdir /data && chown studio:studio /data
WORKDIR /app
COPY --from=studio-build /sparlatorium-blood /usr/local/bin/sparlatorium-blood
COPY --from=web-build /app/dist ./dist
ENV DATA_DIR=/data DIST_DIR=/app/dist PORT=8091 BIND=0.0.0.0
USER 10001:10001
EXPOSE 8091
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD ["sparlatorium-blood","healthcheck"]
CMD ["sparlatorium-blood"]

# Node and Python are test harnesses only; neither exists in the runtime image.
FROM node:24-trixie-slim AS test
RUN apt-get update && apt-get install -y --no-install-recommends python3 && rm -rf /var/lib/apt/lists/* && groupadd --gid 10001 studio && useradd --uid 10001 --gid 10001 --system studio
WORKDIR /app
COPY --from=runtime /usr/local/bin/sparlatorium-blood /usr/local/bin/sparlatorium-blood
COPY --from=runtime /app/dist ./dist
COPY app/tests ./tests
COPY app/src/audition-cache.ts ./src/audition-cache.ts
COPY experiments/blood-poc/mock_services.py /mock_services.py
ENV MOCK_FILE=/mock_services.py STUDIO_BINARY=/usr/local/bin/sparlatorium-blood
USER 10001:10001
CMD ["node","--test","tests/integration.test.mjs","tests/audition-cache.test.mjs"]

FROM runtime AS production
