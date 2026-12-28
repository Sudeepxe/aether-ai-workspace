# syntax=docker/dockerfile:1.7
# MinIO server for dev and CI, compiled from the official source module.
# Docker Hub no longer serves minio/minio (pulls return "pull access
# denied"), so the release this repo already used is built here instead of
# trusting a third-party rebuild. Go checks the module against its public
# checksum database during the build.
# Base images pinned by digest, in `image:tag@digest` form (Ch. 10 F-1
# discipline). Digests captured 2026-12-28.

FROM golang:1.27-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS builder
RUN CGO_ENABLED=0 go install -trimpath -ldflags="-s -w" \
    github.com/minio/minio@RELEASE.2024-08-17T01-24-54Z

FROM alpine:3.22@sha256:49340b346798875b5592e5d420241f2f9cfba5f47e62ebb1446a1b34734e898f
COPY --from=builder /go/bin/minio /usr/local/bin/minio
EXPOSE 9000 9001
ENTRYPOINT ["minio"]
CMD ["server", "/data"]
