# API-прокси на VPS

1. Создайте A-запись API-поддомена на IP VPS и дождитесь DNS.
2. Откройте входящие порты 80 и 443 в firewall.
3. Установите Docker Engine и Docker Compose plugin.
4. Скопируйте каталог `deploy/vps` на сервер и запустите:

```bash
cd deploy/vps
API_DOMAIN=api.example.com docker compose up -d --build
```

Проверка:

```bash
curl https://api.example.com/healthz
```

Контейнер Caddy автоматически получает и продлевает HTTPS-сертификат. Node.js слушает только внутреннюю Docker-сеть; снаружи опубликованы лишь порты Caddy 80/443.

Просмотр логов и перезапуск:

```bash
docker compose logs -f --tail=100
docker compose restart
docker compose up -d --pull=always
```

## Сборщик телеметрии (`brain`)

Контейнер `brain` (Node.js 22 + встроенный SQLite WAL) фоново собирает данные по Минску, обслуживает общий live-кэш для `proxy` и накапливает профили 25-метровых участков дорог, стоянок на остановках и паспортов трекеров. На прокси `server.js` не блокируется при остановке `brain` — при недоступности автоматически идёт прямой запрос в gRPC.

Основные переменные окружения (можно задать в `.env` рядом с `docker-compose.yml`):

- `BRAIN_MODE` — `active` (по умолчанию), `passive` (только то, что проходит через `proxy`) или `off`
- `BRAIN_POLL_PEAK_MS` — интервал опроса в будний час пик (по умолчанию `6000`)
- `BRAIN_POLL_DAY_MS` — интервал днём/в выходные (по умолчанию `8000`)
- `BRAIN_POLL_NIGHT_MS` — интервал ночью `01:00–05:30 Europe/Minsk` (`0` = пауза, по умолчанию)
- `BRAIN_RETENTION_DAYS` — сколько дней сырых `fix_events` держать в SQLite перед архивацией в gzip (по умолчанию `2`)
- `BRAIN_MAX_ARCHIVE_GB` — жёсткий лимит папки архивов (по умолчанию `12`)

Диагностика через прокси:

```bash
curl -X POST https://api.example.com/api/BrainStatus
curl -X POST https://api.example.com/api/BrainHeatmap -H 'Content-Type: application/json' -d '{"limit":50}'
```
