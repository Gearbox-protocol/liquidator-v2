# check=error=true

# Keep this tag in step with `packageManager` in package.json.
FROM --platform=$BUILDPLATFORM ghcr.io/pnpm/pnpm:12.27.0@sha256:2515234560bfc2bd1e938a659df1fcf4f34a526cbfae285a5cb70b836aa0f5fb AS pnpm

FROM ghcr.io/foundry-rs/foundry:v1.10.1@sha256:477ed6a2574fcec250633915433201994a92dc7476697cda02adf684d9b42092 AS foundry

# The Node major of this image, its target-platform twin below and both
# distroless images should match .nvmrc.
#
# Every RUN happens on the native build platform: the workspace install and
# esbuild bundles are arch-independent, so nothing has to be emulated under QEMU.
FROM --platform=$BUILDPLATFORM node:26.15.0-trixie-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS node-build

ENV HUSKY=0
ENV PATH="/opt/pnpm:${PATH}"

COPY --from=pnpm /opt/pnpm /opt/pnpm

# Only supplies a target-platform /usr/bin/timeout; nothing runs in it.
FROM node:26.15.0-trixie-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS node-target

# ---- shared: install the whole workspace once ----
FROM node-build AS deps

WORKDIR /app

# `pnpm fetch` reads only the lockfile, so the download layer stays cached
# across source and manifest changes. The store lives in the layer rather than
# a cache mount, so a cached layer is self-contained in CI.
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch --store-dir /pnpm/store

COPY . .
RUN pnpm install --offline --frozen-lockfile --store-dir /pnpm/store

# ---- shared: build every app (esbuild bundles) ----
FROM deps AS build

RUN pnpm -r build

# ---- liquidator: final image ----
FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:98f3e55809fbef854a14bbcfc7a83e70906ff818643b60ff1c997a1c9ff49ac9 AS liquidator
ARG PACKAGE_VERSION
ENV PACKAGE_VERSION=${PACKAGE_VERSION:-dev}
LABEL org.opencontainers.image.version="${PACKAGE_VERSION}"
LABEL org.opencontainers.image.source=https://github.com/Gearbox-protocol/liquidator-v2

# Same uid as optimist, which creates the output directory this image writes
# into. OUT_DIR defaults to the working directory, so /app must be writable.
USER 1000:1000
WORKDIR /app
COPY --from=build /app/apps/liquidator/build/ /app/
# `cast` (optimistic trace generation) and `timeout` come from target-platform
# stages, so no binary here is built or run under emulation.
COPY --from=foundry /usr/local/bin/cast /app/cast
COPY --from=node-target /usr/bin/timeout /app/timeout
ENV PATH="/app:${PATH}"

ENTRYPOINT ["/nodejs/bin/node", "--enable-source-maps", "/app/index.mjs"]

# ---- optimist: final image ----
FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:98f3e55809fbef854a14bbcfc7a83e70906ff818643b60ff1c997a1c9ff49ac9 AS optimist
ARG OPTIMIST_VERSION
ARG OPTIMIST_TAG
ENV NODE_ENV=production
ENV OPTIMIST_VERSION=${OPTIMIST_VERSION:-dev}
ENV OPTIMIST_TAG=${OPTIMIST_TAG:-dev}
LABEL org.opencontainers.image.version="${OPTIMIST_VERSION}"
LABEL org.opencontainers.image.source=https://github.com/Gearbox-protocol/liquidator-v2

USER 1000:1000
WORKDIR /app
COPY --from=build /app/apps/optimist/build/ /app/

ENTRYPOINT ["/nodejs/bin/node", "--enable-source-maps", "/app/index.mjs"]
