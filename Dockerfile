# syntax=docker/dockerfile:1
# Serveur Loginu : interface web, lecture des logs montés dans /logs et réception réseau.
#
#   docker run -p 8080:8080 -p 7071:7071/udp -p 514:5514/udp -p 514:5514/tcp \
#     -v /var/log:/logs:ro -e LOGINU_TOKEN=mon-jeton -e LOGINU_UDP=0.0.0.0:7071 \
#     ghcr.io/mrbiggleux/loginu-server
#
# Syslog : reçu sur 5514 dans le conteneur (sans droits particuliers), publié sur 514.
#
# HTTPS : monter le certificat et la clé, puis LOGINU_TLS_CERT et LOGINU_TLS_KEY.

FROM node:22-bookworm-slim AS web
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM rust:1-bookworm AS server
WORKDIR /src
COPY . .
RUN cargo build --release --locked -p loginu-server

FROM debian:bookworm-slim
RUN useradd --system --uid 10001 loginu && mkdir -p /logs
COPY --from=server /src/target/release/loginu-server /usr/local/bin/loginu-server
COPY --from=web /src/dist /usr/share/loginu/web
ENV LOGINU_LISTEN=0.0.0.0:8080 \
    LOGINU_WEB=/usr/share/loginu/web \
    LOGINU_ROOTS=/logs \
    LOGINU_SYSLOG=0.0.0.0:5514
EXPOSE 8080 7071/udp 5514/udp 5514/tcp
USER loginu
ENTRYPOINT ["loginu-server"]
