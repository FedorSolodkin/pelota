# Проверка Cloudflare — 3 декабря 2026

Проверка выполнена только чтением. Ничего не публиковалось, база и права ключей не менялись.

## Тестовый Worker `peloni-crm-webhook-test`
- Активная версия: `3ace67cf` («Remove sandbox read access diagnostic»), 100% трафика, Wrangler, 3 декабря 16:45 UTC.
- D1: привязка `DB` → `peloni-cabinet-staging-dec26` (тестовая). Рабочая `peloni-operator-cabinet` не подключена.
- Логи (Observability) выключены, поэтому результат диагностики `e47e4cc1` не виден.

## Может ли ключ прочитать INV-000002 и транзакцию — нет
- `fetchInvoice` и `fetchTransaction` используют `env.HIGHLEVEL_API_TOKEN`. Этого секрета у Worker нет, поэтому запросы падают на «HighLevel read access is not configured».
- У OAuth-приложения scope только `invoices.readonly oauth.write`. Без `payments/transactions.readonly` транзакция не читается.
- В staging D1 записи INV-000002 нет: в `payment_snapshots` только тестовые записи; таблица `evidence_binding_audit` пустая.
- Живой запрос к HighLevel не делался: в текущей версии нет эндпоинта только для чтения.

## Автосборка или автопубликация при push или PR — нет
- Ни у одного из 5 активных Worker не подключён Git в Builds. Все версии залиты через Wrangler или Dashboard.
- Account API tokens: нет ни одного. User API tokens посмотреть не удалось.
- В репозитории (ветка `main`) нет `.github/workflows`, значит GitHub Actions ничего не деплоит.

## Что нужно для предоплаты $196.75 в тестовой карточке
Один ключ с чтением счетов и транзакций в тестовой локации:
- либо секрет `HIGHLEVEL_API_TOKEN` в тестовом Worker (scope `invoices.readonly` + `payments/transactions.readonly`);
- либо добавить `payments/transactions.readonly` в OAuth-приложение, переустановить его и брать ключ из `sandbox_oauth_vault`.

После этого синхронизация должна записать в staging `payment_snapshots` строку по INV-000002 и транзакции: `amount_cents = 19675`, `status = confirmed`, привязка к тестовой сделке. Изменение прав ключа — только с разрешения Ярика.
