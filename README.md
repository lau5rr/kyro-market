# KYRO MARKET

Мультитенантная e-commerce платформа для Telegram Mini Apps. Стек: TypeScript, Cloudflare Workers, D1, Telegram Web Apps.

## Текущий статус

В репозитории есть адаптивная витрина, каталог, страницы товаров с вариантами и отзывами, серверная корзина, избранное, оформление и история заказов. Добавлены базовая панель владельца, CRUD товаров и категорий, управление остатками, заказами, настройками и отзывами. В D1 применены миграции `0001`–`0011`.

**Платежи не подключены.** Доступны только варианты согласования оплаты при получении или банковским переводом. Фиктивного подтверждения оплаты нет. Реальные платёжные и логистические адаптеры, а также интеграционные тесты ещё требуют реализации. До завершения этих этапов проект нельзя считать готовым к приёму реальных платежей.

## Инфраструктура

- Worker: `kyro-market`
- D1: `kyro-market-db`
- Demo store slug: `kyro`
- D1 database ID уже указан в `wrangler.toml`

## Локальный запуск

Требуется Node.js 20+.

```bash
npm install
npm run typecheck
npm run dev
```

## Миграции

```bash
npx wrangler d1 migrations apply kyro-market-db --local
npx wrangler d1 migrations apply kyro-market-db --remote
```

В подключённой D1 уже применены `0001_initial.sql`, `0002_demo_store.sql`, `0003_atomic_order_reservations.sql`, `0004_order_status_inventory.sql`, `0005_notification_retries.sql`, `0006_product_media_reviews.sql`, `0007_checkout_price_guard.sql`, `0008_active_product_checkout_guard.sql`, `0009_checkout_promocodes.sql`, `0010_api_rate_limits.sql` и `0011_inventory_ledger_semantics.sql`. Не запускайте их SQL вручную повторно. Новые изменения добавляйте следующими файлами в `migrations/`.

## Деплой

В репозитории есть ручной GitHub Actions workflow **Deploy**. Добавьте repository secret `CLOUDFLARE_API_TOKEN` (токен с правом редактирования Workers) в GitHub → Settings → Secrets and variables → Actions, затем запустите Actions → Deploy → Run workflow. Workflow проверит типы, frontend JS, тесты и npm audit перед публикацией Worker и статических файлов.

После деплоя задайте в Cloudflare Worker secrets `BOT_TOKEN` и `WEBHOOK_SECRET`. Затем выполните Telegram setup команду из раздела ниже.

## Telegram

1. Создайте Telegram-бота и задайте секреты Worker:

```bash
npx wrangler secret put BOT_TOKEN
npx wrangler secret put WEBHOOK_SECRET
```

2. Публичный URL уже указан в `wrangler.toml` как `PUBLIC_APP_URL`. После деплоя настройте webhook командой `curl -X POST https://kyro-market.diniabariev.workers.dev/api/telegram/setup -H 'x-setup-secret: ВАШ_WEBHOOK_SECRET'`.

3. Откройте бота и отправьте `/start`. Если таблица `store_admins` пуста, первый приватный пользователь, запустивший бота, автоматически получает роль владельца демонстрационного магазина.

4. Добавьте Telegram ID владельца в `store_admins`:

```sql
INSERT INTO store_admins (store_id, telegram_id, role)
VALUES ('store_kyro_demo', 'YOUR_TELEGRAM_ID', 'owner');
```

API проверяет подпись Telegram `initData` на сервере. Корзина, избранное, заказы и профиль доступны только из авторизованного Telegram Mini App. Не передавайте BOT_TOKEN клиенту и не храните его в Git.

## API

Публичные:
- `GET /api/health`
- `GET /api/stores`
- `GET /api/store/:slug/products`
- `GET /api/store/:slug/products/:productId`
- `GET /api/store/:slug/categories`

Покупатель и владелец (заголовок `x-telegram-init-data`):
- `POST /api/stores` (создание магазина)
- `GET /api/my-stores` (магазины текущего владельца)
- `GET /api/store/:slug/me`
- `GET /api/store/:slug/cart`
- `POST /api/store/:slug/cart/items`
- `DELETE /api/store/:slug/cart/items/:variantId`
- `GET|POST /api/store/:slug/favorites`
- `DELETE /api/store/:slug/favorites/:productId`
- `POST /api/store/:slug/checkout` (уникальный заголовок `Idempotency-Key`)
- `GET /api/store/:slug/orders`
- `GET /api/store/:slug/orders/:orderId`
- `POST /api/store/:slug/products/:productId/reviews` (отзыв после завершённого заказа)

Администратор магазина:
- `GET /api/store/:slug/admin/summary`
- `GET /api/store/:slug/admin/orders`
- `PATCH /api/store/:slug/admin/orders/:orderId/status`
- `GET|POST /api/store/:slug/admin/products`
- `PATCH|DELETE /api/store/:slug/admin/products/:productId`
- `PATCH /api/store/:slug/admin/products/:productId/stock`
- `POST /api/store/:slug/admin/products/:productId/images`
- `GET|POST /api/store/:slug/admin/categories`
- `PATCH|DELETE /api/store/:slug/admin/categories/:categoryId`
- `GET /api/store/:slug/admin/customers`
- `GET|PATCH /api/store/:slug/admin/settings`
- `GET|POST /api/store/:slug/admin/promos`
- `PATCH|DELETE /api/store/:slug/admin/promos/:promoId`
- `GET /api/store/:slug/admin/reviews`
- `PATCH /api/store/:slug/admin/reviews/:reviewId`

## Склад, заказы и уведомления

В журнале `stock_movements` поле `delta` отражает изменение физического остатка, а `reserved_delta` — изменение резерва. Доступный остаток равен `stock - reserved`. D1-триггер резервирует товары при создании позиций заказа. Если товара не хватает, D1 отклоняет batch оформления. Отмена заказа освобождает резерв, перевод в `completed` списывает его со склада. Переходы статусов проверяются, повторное закрытие блокируется.

Промокоды проверяются на сервере, скидка и счётчик использования фиксируются вместе с заказом. Cron запускает обработчик Telegram notification outbox раз в минуту. Ошибки отправки сохраняются и повторяются с ограничением числа попыток. Для отправки требуется секрет `BOT_TOKEN`; бот должен иметь возможность написать получателю.

## Перед публичным запуском

- Подключить и протестировать платёжные адаптеры; не считать заказ оплаченным по ответу клиента.
- Подключить логистические адаптеры и расчёт стоимости доставки.
- Добавить мониторинг и интеграционные тесты конкурентного оформления.
- Проверить tenant isolation на всех CRUD и административных маршрутах.
