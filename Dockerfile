# syntax=docker/dockerfile:1
# Serveur Loggy : interface web, lecture des logs montés dans /logs et réception réseau.
#
#   docker run -p 8080:8080 -p 7071:7071/udp -v /var/log:/logs:ro \
#     -e LOGGY_TOKEN=mon-jeton -e LOGGY_UDP=0.0.0.0:7071 ghcr.io/mrbiggleux/loggy-server
#
# HTTPS : monter le certificat et la clé, puis LOGGY_TLS_CERT et LOGGY_TLS_KEY.

FROM node:22-bookworm-slim AS web
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM rust:1-bookworm AS server
WORKDIR /src
COPY . .
RUN cargo build --release --locked -p loggy-server

FROM debian:bookworm-slim
RUN useradd --system --uid 10001 loggy && mkdir -p /logs
COPY --from=server /src/target/release/loggy-server /usr/local/bin/loggy-server
COPY --from=web /src/dist /usr/share/loggy/web
ENV LOGGY_LISTEN=0.0.0.0:8080 \
    LOGGY_WEB=/usr/share/loggy/web \
    LOGGY_ROOTS=/logs
EXPOSE 8080 7071/udp
USER loggy
ENTRYPOINT ["loggy-server"]
