# KYRO MARKET

Мультитенантная e-commerce платформа для Telegram Mini Apps. Стек: TypeScript, Cloudflare Workers, D1, Telegram Web Apps.

## Текущий статус

В репозитории уже есть адаптивная витрина, каталог и категории, серверная корзина, избранное, оформление заказа, история заказов, базовая админская сводка и управление статусами. D1 содержит миграции `0001`–`0004` и демонстрационный магазин.

**Платежи не подключены:** доступны только способы согласования оплаты при получении или банковским переводом. Никакого фиктивного подтверждения оплаты нет. Автоматические платёжные и логистические адаптеры, промокоды в checkout, rate limiting и интеграционные тесты ещё требуют реализации. Базовая панель владельца, CRUD товаров/категорий, склад, отзывы и обработчик notification outbox уже добавлены. Не используйте проект для приёма реальных платежей, пока эти части не будут закончены и проверены.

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

В D1 уже применены миграции `0001_initial.sql`, `0002_demo_store.sql`, `0003_atomic_order_reservations.sql` и `0004_order_status_inventory.sql`. Не запускайте SQL этих миграций вручную повторно; новые изменения добавляйте следующими файлами в `migrations/`.

## Telegram

1. Создайте Telegram-бота и задайте секрет Worker:

```bash
npx wrangler secret put BOT_TOKEN
```

2. Установите Mini App URL в настройках бота.
3. Добавьте Telegram ID владельца в `store_admins` для нужного магазина:

```sql
INSERT INTO store_admins (store_id, telegram_id, role)
VALUES ('store_kyro_demo', 'YOUR_TELEGRAM_ID', 'owner');
```

API проверяет подпись Telegram `initData` на сервере. Запросы корзины, избранного, заказов и профиля доступны только из авторизованного Telegram Mini App. Не передавайте BOT_TOKEN клиенту и не храните его в Git.

## Основные API

Публичные:
- `GET /api/health`
- `GET /api/stores`
- `GET /api/store/:slug/products`
- `GET /api/store/:slug/products/:productId`
- `GET /api/store/:slug/categories`

Авторизованные через `x-telegram-init-data`:
- `GET /api/store/:slug/me`
- `GET /api/store/:slug/cart`
- `POST /api/store/:slug/cart/items`
- `DELETE /api/store/:slug/cart/items/:variantId`
- `GET|POST /api/store/:slug/favorites`
- `DELETE /api/store/:slug/favorites/:productId`
- `POST /api/store/:slug/checkout` (передавайте уникальный `Idempotency-Key`)
- `GET /api/store/:slug/orders`
- `GET /api/store/:slug/orders/:orderId`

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
- `GET /api/store/:slug/admin/reviews`
- `PATCH /api/store/:slug/admin/reviews/:reviewId`

## Склад и заказы

Остатки рассчитываются как `stock - reserved`. D1-триггер резервирует остаток при вставке позиции заказа. Если хотя бы одной позиции не хватает, D1 отклоняет операцию. Отмена заказа освобождает резерв, перевод в `completed` списывает зарезервированное количество. Повторное закрытие заказа блокируется условием перехода статуса.

## Перед публичным запуском

- Подключить и протестировать платёжные адаптеры; не считать заказ оплаченным по ответу клиента.
- Завершить CRUD товаров/категорий, настройки магазина и управление промокодами.
- Реализовать доставку и Telegram-обработчик notification outbox.
- Добавить rate limiting, ограничение частоты чувствительных операций и мониторинг.
- Добавить автоматические тесты конкурентного оформления, повторного запроса, отмены и списания остатков.
- Проверить tenant isolation на всех CRUD и административных маршрутах.
