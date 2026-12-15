# Poker-Tracker Add-on-Image.
# Alle Artefakte (Server-Bundle, Frontend, Migrationen) sind bereits gebaut – auf dem Pi wird nichts kompiliert.
# Native Module: better-sqlite3 enthält vorgebaute Binärdateien (u. a. linuxmusl-arm64),
# @node-rs/argon2 lädt sie als optionale Abhängigkeit. Deshalb --ignore-scripts und keine Build-Werkzeuge.
FROM node:24-alpine

RUN apk add --no-cache tini bash tailscale

WORKDIR /app
COPY app/package.json app/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force \
    && node -e "new (require('better-sqlite3'))(':memory:').prepare('select 1').get(); require('@node-rs/argon2')"

COPY app/ ./
COPY rootfs/ /
RUN chmod 755 /usr/local/bin/start.sh /usr/local/bin/poker-snapshot

ENV NODE_ENV=production \
    POKER_DATA_DIR=/data \
    POKER_HOST=0.0.0.0 \
    POKER_PORT=8080 \
    POKER_RESET_PASSWORD_FILE=/config/reset-password \
    POKER_RESTORE_DIR=/config/restore

# -g: Signale an die ganze Prozessgruppe (Node + tailscaled) weiterleiten
ENTRYPOINT ["/sbin/tini", "-g", "--"]
CMD ["/usr/local/bin/start.sh"]
