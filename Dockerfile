
FROM golang:1.23-bookworm AS builder

WORKDIR /src

COPY go.mod ./
RUN go mod download

COPY . .

RUN CGO_ENABLED=0 go build \
    -trimpath \
    -ldflags="-s -w" \
    -o /red-moon .

FROM debian:bookworm-slim

RUN useradd --system --uid 10001 redmoon \
    && mkdir -p /app/web /app/data \
    && chown -R redmoon:redmoon /app

WORKDIR /app

COPY --from=builder /red-moon /app/red-moon
COPY web/ /app/web/

USER redmoon

ENV LISTEN_ADDR=0.0.0.0:2053
ENV DB_PATH=/app/data/redmoon.db

EXPOSE 2053

VOLUME ["/app/data"]

ENTRYPOINT ["/app/red-moon"]
