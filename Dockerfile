# check=error=true

# Keep this tag in step with `packageManager` in package.json.
FROM --platform=$BUILDPLATFORM ghcr.io/pnpm/pnpm:12.27.0@sha256:2515234560bfc2bd1e938a659df1fcf4f34a526cbfae285a5cb70b836aa0f5fb AS pnpm

FROM ghcr.io/foundry-rs/foundry:v1.10.1@sha256:477ed6a2574fcec250633915433201994a92dc7476697cda02adf684d9b42092 AS foundry

# The Node major of this image, its target-platform twin below and both
# distroless images should match .nvmrc.
#
# Every RUN happens on the native build platform: the workspace install and
# esbuild bundles are arch-independent, and node-pty ships prebuilds for every
# architecture inside the package, so nothing has to be emulated under QEMU.
FROM --platform=$BUILDPLATFORM node:26.15.0-trixie-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS node-build

ENV HUSKY=0
ENV PATH="/opt/pnpm:${PATH}"

COPY --from=pnpm /opt/pnpm /opt/pnpm

# Only supplies a target-platform /usr/bin/timeout; nothing runs in it.
FROM node:26.15.0-trixie-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS node-target

# ---- shared: install the whole workspace once ----
FROM node-build AS deps

WORKDIR /app

# Copy only manifests + lockfile first so the install layer stays cached across
# source-only changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/liquidator/package.json apps/liquidator/
COPY apps/optimist/package.json apps/optimist/
COPY packages/liquidator-v2-config/package.json packages/liquidator-v2-config/
COPY packages/cli-utils/package.json packages/cli-utils/

RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir /pnpm/store

COPY . .

# ---- shared: build every app (esbuild bundles) ----
FROM deps AS build

RUN pnpm -r build

# ---- liquidator: production node_modules (flat) ----
FROM node-build AS liquidator-prod

WORKDIR /app

COPY --from=build /app/package.json /app/pnpm-lock.yaml /app/pnpm-workspace.yaml /app/
COPY --from=build /app/apps/liquidator/package.json /app/apps/liquidator/package.json
COPY --from=build /app/apps/optimist/package.json /app/apps/optimist/package.json
COPY --from=build /app/packages/liquidator-v2-config/package.json /app/packages/liquidator-v2-config/package.json
COPY --from=build /app/packages/cli-utils/package.json /app/packages/cli-utils/package.json
COPY --from=build /app/apps/liquidator/build/ /app/apps/liquidator/build

RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm pkg delete scripts.prepare \
    && pnpm install --prod --frozen-lockfile --store-dir /pnpm/store

# The bundled entry runs from /app/index.mjs and imports the only external
# runtime dependency (@homebridge/node-pty-prebuilt-multiarch, native bindings)
# via ESM, which resolves only through node_modules. pnpm hoists it privately
# under .pnpm, so expose it at the top level.
RUN mkdir -p /app/node_modules/@homebridge \
    && ln -s /app/node_modules/.pnpm/node_modules/@homebridge/node-pty-prebuilt-multiarch \
       /app/node_modules/@homebridge/node-pty-prebuilt-multiarch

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
COPY --from=liquidator-prod /app/node_modules /app/node_modules
COPY --from=liquidator-prod /app/apps/liquidator/build/ /app/
# `cast` (optimistic trace generation) and `timeout` come from target-platform
# stages, so no binary here is built or run under emulation.
COPY --from=foundry /usr/local/bin/cast /app/cast
COPY --from=node-target /usr/bin/timeout /app/timeout
ENV PATH="/app:${PATH}"

ENTRYPOINT ["/nodejs/bin/node", "--enable-source-maps", "/app/index.mjs"]

# ---- optimist: final image (esbuild output is fully bundled) ----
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
