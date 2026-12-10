# check=error=true

# ---- shared: install the whole workspace once ----
# Built on the native build platform: the workspace install and esbuild bundle
# are arch-independent, so we avoid emulating this heavy step under QEMU.
FROM --platform=$BUILDPLATFORM node:24.22.1-trixie AS deps

ENV HUSKY=0

# Must match `packageManager` in package.json. Installed outside the store:
# pnpm links global packages into the store, which is a cache mount below and
# therefore absent from later layers.
RUN npm install -g pnpm@12.18.0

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
FROM node:24.22.1-trixie AS liquidator-prod

RUN npm install -g pnpm@12.18.0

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
FROM gcr.io/distroless/nodejs24-debian13@sha256:51e7a46572a894c9c7be64145d557fc3f9ae167d52b86aa9dcf8daea99d06e55 AS liquidator
ARG PACKAGE_VERSION
ENV PACKAGE_VERSION=${PACKAGE_VERSION:-dev}
LABEL org.opencontainers.image.version="${PACKAGE_VERSION}"
LABEL org.opencontainers.image.source=https://github.com/Gearbox-protocol/liquidator-v2

WORKDIR /app
COPY --from=liquidator-prod /app/node_modules /app/node_modules
COPY --from=liquidator-prod /app/apps/liquidator/build/ /app/
# `cast` (optimistic trace generation) pulled from the official multi-arch
# foundry image; COPY --from resolves to the target platform automatically.
COPY --from=ghcr.io/foundry-rs/foundry:v1.7.1 /usr/local/bin/cast /app/cast
COPY --from=liquidator-prod /usr/bin/timeout /app/timeout
ENV PATH="/app:${PATH}"

ENTRYPOINT ["/nodejs/bin/node", "--enable-source-maps", "/app/index.mjs"]

# ---- optimist: final image (esbuild output is fully bundled) ----
FROM gcr.io/distroless/nodejs24-debian13@sha256:51e7a46572a894c9c7be64145d557fc3f9ae167d52b86aa9dcf8daea99d06e55 AS optimist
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
