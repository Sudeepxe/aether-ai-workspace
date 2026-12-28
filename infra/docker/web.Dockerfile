# syntax=docker/dockerfile:1.7
# Aether web image — build stage only produces static assets; in the demo
# topology Caddy serves them (Blueprint §10.0). This image exists for CI
# artifact/scan purposes and local preview.
# Base images pinned by digest, in `image:tag@digest` form so the tag
# stays human-readable next to the immutable pin (Ch. 10 F-1 discipline:
# no `latest`, no mutable tags). Digests captured 2026-12-28, node image
# bumped to 22-slim 2026-08-15 (Sprint 3): jsdom/testing-library's latest
# majors require Node >=22, and Node 20 is past its LTS window by this
# date anyway — this is a currency fix, not a scope change.

FROM node:22-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS builder
WORKDIR /build
COPY apps/web/package.json apps/web/package-lock.json* ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY apps/web .
RUN npm run build

FROM caddy:2-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0 AS runtime
# Caddy's image is rebuilt less often than Alpine publishes fixes.
RUN apk upgrade --no-cache
COPY --from=builder /build/dist /usr/share/caddy
EXPOSE 80
