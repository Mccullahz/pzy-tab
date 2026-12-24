# roasterd: build a static binary, ship it on distroless as non-root.
#
# no shell, no package manager, no git, no Go toolchain in the runtime image --
# just the binary. the healthcheck uses the binary's own -healthcheck flag
# because there is no curl/wget to call.

FROM golang:1.27-alpine AS build

WORKDIR /src

COPY go.mod go.sum ./
RUN go mod download

COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o /out/roasterd ./cmd/roasterd

FROM gcr.io/distroless/static-debian12:nonroot

COPY --from=build /out/roasterd /roasterd

USER nonroot:nonroot

ENV PORT=8080
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD ["/roasterd", "-healthcheck"]

ENTRYPOINT ["/roasterd"]
