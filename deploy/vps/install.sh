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

if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
  # Install only the packages required by the relay. The generic get.docker.com
  # installer also requests docker-model-plugin, which is absent on Ubuntu 20.04.
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  . /etc/os-release
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $VERSION_CODENAME stable" > /etc/apt/sources.list.d/docker.list
  apt-get update
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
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

install -d -m 0755 "$INSTALL_DIR" "$INSTALL_DIR/brain"
for file in server.js rail.js docker-compose.yml Caddyfile; do
  curl -fsSL "$RAW_BASE/$file" -o "$INSTALL_DIR/$file"
done
for file in index.mjs grpc.mjs geo.mjs storage.mjs worldModel.mjs predictor.mjs; do
  curl -fsSL "$RAW_BASE/brain/$file" -o "$INSTALL_DIR/brain/$file"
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
