# API image.
#
# pnpm monorepo with a shared package, which `fly launch` doesn't know how to
# assemble: it generates a single-project Dockerfile and the build fails when
# resolving `@ret/shared`. Hence the hand-written file.
#
# node:22-slim (Debian) instead of Alpine: Prisma needs OpenSSL, and the
# musl + OpenSSL combination is the classic source of "query engine not found"
# in production. Debian costs a few MB and saves an afternoon.

ARG NODE_VERSION=22
ARG PNPM_VERSION=10.34.9

# ---------------------------------------------------------------- base
FROM node:${NODE_VERSION}-slim AS base
ARG PNPM_VERSION
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
RUN npm install -g pnpm@${PNPM_VERSION}
WORKDIR /app

# ---------------------------------------------------------------- build
FROM base AS build

# Manifests first: as long as they don't change, the install layer is reused
# and the build doesn't re-download dependencies.
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/

RUN pnpm install --frozen-lockfile

COPY packages/shared packages/shared
COPY apps/api apps/api

# The Prisma client must be generated before tsc: the API build imports types
# from @prisma/client.
RUN pnpm --filter @ret/api exec prisma generate
RUN pnpm --filter @ret/shared build
RUN pnpm --filter @ret/api build

# `pnpm deploy` assembles a self-contained tree with production dependencies
# only, resolving @ret/shared to the dist that was just compiled.
RUN pnpm --filter @ret/api deploy --prod --legacy /out

# And generate the Prisma client AGAIN, inside /out.
#
# The tree `pnpm deploy` assembles comes from the lockfile, and the generated
# client is not in the lockfile — it is an artifact of `prisma generate`, not
# a registry package. Without this step the container boots and crashes on the
# first require with "Cannot find module '.prisma/client/default'", an error
# the build doesn't surface: it only appears at runtime.
RUN mkdir -p /out/prisma \
 && cp -R apps/api/prisma/. /out/prisma/ \
 && cd /out && pnpm exec prisma generate

# ---------------------------------------------------------------- runtime
FROM base AS runtime
ENV NODE_ENV=production

# /out already brings the schema and migrations in prisma/, which is where
# Fly's release_command runs `prisma migrate deploy` before any new machine
# receives traffic.
COPY --from=build /out /app

# Do not run as root.
USER node

EXPOSE 8080

# The API is the default. The worker runs from the SAME image, swapping only
# the command — the fly.toml process group picks it (`node dist/worker.js`). A
# single image guarantees both run the exact same code.
CMD ["node", "dist/main.js"]
