# check=error=true

# Keep this tag in step with `packageManager` in package.json.
FROM --platform=$BUILDPLATFORM ghcr.io/pnpm/pnpm:12.30.1@sha256:3124aecab7198bf53e203bad0cb9bb21e07840bffaad6482737bc7ec28c4a448 AS pnpm

FROM ghcr.io/foundry-rs/foundry:v1.11.0@sha256:73cea6c040a2389ba81024b192450226be495638e390d3aa1a943c69b4d94610 AS foundry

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
FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:1999add58ac3e8267655ac284abb7a518edd4bc39c2d41fa77beb50844421661 AS liquidator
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
FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:1999add58ac3e8267655ac284abb7a518edd4bc39c2d41fa77beb50844421661 AS optimist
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
