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
