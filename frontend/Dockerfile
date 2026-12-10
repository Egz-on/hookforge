# The frontend's static/standalone image — the self-hosted twin of a Vercel
# deploy (faza6 decision #12: build once, ship either way, no vendor APIs in
# app code).
#
# Three stages so the runtime image carries neither npm nor devDependencies:
# `deps` resolves node_modules from the lockfile alone (best layer-cache hit
# rate: the layer survives every source edit), `build` produces the standalone
# server (`BUILD_STANDALONE=1` — see next.config.ts for why the flag exists),
# and `runtime` copies exactly the three artifacts `output: "standalone"`
# documents: the pruned server, the static assets, and `public/`.
#
# Build from the repository root (the context needs openapi.json's sibling
# tree only if codegen ran — it is committed, so the frontend directory alone
# suffices):
#
#   docker build -t hookforge-frontend ./frontend
#
# Runtime configuration arrives as env vars, the same ones a Vercel project
# would set: HOOKFORGE_API_URL (BFF → backend), APP_ORIGIN, and optionally
# NEXT_PUBLIC_* values baked at build time via --build-arg.

FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# `npm ci` and nothing else: the lockfile is the contract, and a cache mount
# keeps repeated builds from re-downloading the world.
RUN --mount=type=cache,target=/root/.npm npm ci

FROM node:22-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
# NEXT_PUBLIC_* values are inlined into the client bundle at build time — they
# are *public by definition* (the CSP and the secret-leak CI grep depend on
# that), which is why passing them as build args is safe.
ARG NEXT_PUBLIC_API_BASE_URL=""
ARG NEXT_PUBLIC_REALTIME_URL=""
ARG NEXT_PUBLIC_SENTRY_DSN=""
ARG NEXT_PUBLIC_SITE_URL=""
ARG HOOKFORGE_PROXY_URL=""
ARG HOOKFORGE_BUILD_CPUS=""
ARG NODE_BUILD_OPTIONS=""
ENV NEXT_PUBLIC_API_BASE_URL=${NEXT_PUBLIC_API_BASE_URL}
ENV NEXT_PUBLIC_REALTIME_URL=${NEXT_PUBLIC_REALTIME_URL}
ENV NEXT_PUBLIC_SENTRY_DSN=${NEXT_PUBLIC_SENTRY_DSN}
ENV NEXT_PUBLIC_SITE_URL=${NEXT_PUBLIC_SITE_URL}
ENV HOOKFORGE_PROXY_URL=${HOOKFORGE_PROXY_URL}
ENV HOOKFORGE_BUILD_CPUS=${HOOKFORGE_BUILD_CPUS}
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN NODE_OPTIONS="$NODE_BUILD_OPTIONS" BUILD_STANDALONE=1 npm run build

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
# The unprivileged user the base image already ships; nothing here needs root.
USER node
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
EXPOSE 3000
ENV PORT=3000
# `server.js` is the standalone entrypoint `next build` emitted — `next start`
# deliberately refuses standalone output (next.config.ts records why).
CMD ["node", "server.js"]
