# KYRO MARKET

Мультитенантная e-commerce платформа для Telegram Mini Apps. Стек: TypeScript, Cloudflare Workers, D1, Telegram Web Apps.

## Статус

Начальный фундамент проекта: схема D1, API health/stores/catalog/categories/customer identity/admin summary и адаптивная витрина. Оформление заказов, резервирование склада, платежи и полноценная админ-панель ещё находятся в разработке — не используйте текущую сборку для приёма реальных платежей.

## Требования

- Node.js 20+
- аккаунт Cloudflare
- Telegram-бот и его токен

## Локальный запуск

```bash
npm install
npx wrangler d1 create kyro-market-db
```

Скопируйте выданный database_id в `wrangler.toml`, затем:

```bash
npx wrangler d1 migrations apply kyro-market-db --local
npm run dev
```

Для Telegram-проверки задайте секрет:

```bash
npx wrangler secret put BOT_TOKEN
```

## Деплой

```bash
npx wrangler d1 migrations apply kyro-market-db --remote
npm run deploy
```

Перед публичным запуском настройте CORS под домен Mini App, rate limiting, Telegram webhook и мониторинг.

## Создание первого магазина

После применения миграций добавьте магазин SQL-запросом:

```sql
INSERT INTO stores (id, slug, name, description)
VALUES ('store_kyro', 'kyro', 'KYRO STORE', 'Демонстрационный магазин KYRO MARKET');
```

Добавьте администратора, заменив Telegram ID:

```sql
INSERT INTO store_admins (store_id, telegram_id, role)
VALUES ('store_kyro', 'YOUR_TELEGRAM_ID', 'owner');
```

## Важные замечания безопасности

- API принимает Telegram initData в заголовке `x-telegram-init-data` и проверяет подпись на сервере при наличии BOT_TOKEN.
- Не размещайте BOT_TOKEN в клиентском коде.
- Все таблицы бизнес-данных имеют store_id; запросы каталога и панели ограничиваются ID найденного магазина.
- Перед производственным запуском необходимы транзакционные сценарии заказа/склада, полноценная CSRF/CORS-политика, rate limiting и тесты конкурентных покупок.
