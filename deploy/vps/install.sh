#!/usr/bin/env bash
set -Eeuo pipefail

DOMAIN="${1:-}"
INSTALL_DIR=/opt/trackbus-relay
RAW_BASE=https://raw.githubusercontent.com/mprokhorov/trackBus/main/deploy/vps

if [[ $EUID -ne 0 ]]; then
  echo 'Запустите скрипт от root или через sudo.' >&2
  exit 1
fi
if [[ ! "$DOMAIN" =~ ^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]]; then
  echo "Использование: $0 api.example.com" >&2
  exit 1
fi
if ! getent ahostsv4 "$DOMAIN" >/dev/null 2>&1; then
  echo "Домен $DOMAIN не резолвится. Сначала создайте A-запись на IP этого VPS." >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y ca-certificates curl

if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker
if ! docker compose version >/dev/null 2>&1; then
  echo 'Docker Compose plugin не установлен.' >&2
  exit 1
fi

if command -v ufw >/dev/null 2>&1 && ufw status | grep -q '^Status: active'; then
  ufw allow 80/tcp
  ufw allow 443/tcp
fi

install -d -m 0755 "$INSTALL_DIR"
for file in server.js docker-compose.yml Caddyfile; do
  curl -fsSL "$RAW_BASE/$file" -o "$INSTALL_DIR/$file"
done

cd "$INSTALL_DIR"
API_DOMAIN="$DOMAIN" docker compose up -d

for attempt in $(seq 1 45); do
  if curl -fsSL --max-time 5 "https://$DOMAIN/healthz" >/dev/null 2>&1; then
    echo
    echo "Готово: https://$DOMAIN"
    echo "Healthcheck: https://$DOMAIN/healthz"
    exit 0
  fi
  sleep 2
done

echo 'Сервис запущен, но HTTPS healthcheck ещё недоступен. Последние логи:' >&2
docker compose logs --tail=80
exit 1
