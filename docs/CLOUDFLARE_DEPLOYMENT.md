# Cloudflare deployment runbook

## Середовища

| Target | API Worker | Web Worker | D1 | Як деплоїться |
|---|---|---|---|---|
| `live` (top-level `wrangler.jsonc`) | `vikora-api` | `vikora-web-local` | `vikora_db` | автоматично після кожного push у `main` |
| `staging` | `vikora-api-staging` | `vikora-web-staging` | `vikora-staging` (placeholder) | вручну, `workflow_dispatch` |
| `production` | `vikora-api-prod` | `vikora-web` | `vikora-production` (placeholder) | вручну, `workflow_dispatch` + required reviewers |

## CD (GitHub Actions)

`.github/workflows/deploy-cloudflare.yml`: push у `main` → повний CI (`ci.yml` через `workflow_call`) → remote D1 migrations → deploy API Worker → `/health` → build і deploy Next.js (OpenNext) → smoke-test `/` і `/api/contacts`. Pull requests проганяють лише CI.

Одноразове налаштування в GitHub (Settings → Secrets and variables → Actions):

- secrets `CLOUDFLARE_API_TOKEN` (Workers Scripts:Edit, D1:Edit, Queues:Edit, Account Settings:Read конкретного account) і `CLOUDFLARE_ACCOUNT_ID`;
- variable `CLOUDFLARE_DEPLOY_ENABLED=true` — без нього deploy-jobs пропускаються, CI все одно виконується;
- Environment `live`: variable `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (обов'язково для робочої форми заявки); `API_URL` і `NEXT_PUBLIC_SITE_URL` необов'язкові (за замовчуванням `*.vikora-info.workers.dev`);
- Environments `staging` / `production`: `API_URL`, `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`; для `production` увімкнути required reviewers.

Після ввімкнення GitHub CD вимкнути автоматичні deploy у Cloudflare Workers Builds (Workers → `vikora-api` / `vikora-web-local` → Settings → Builds), інакше кожен push деплоїться двічі і в обхід CI.

## Підготовка staging / production

1. Створити D1 `vikora-staging` / `vikora-production`, queues `vikora-events-staging`, `vikora-events` і DLQ.
2. Записати реальні D1 UUID у відповідні `env` секції `cloudflare-backend/wrangler.jsonc` (workflow відмовиться деплоїти placeholder).
3. Worker secrets для кожного environment (`wrangler secret put <NAME> --env <env>`): `TURNSTILE_SECRET`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `NOTION_TOKEN`.
4. Vars у `wrangler.jsonc`: `NOTION_DATA_SOURCE_ID`, `TELEGRAM_MANAGER_CHAT_ID` (числовий ID менеджера; менеджер має спершу натиснути /start у боті), `TELEGRAM_BOT_USERNAME` без `@`.
5. Адміни бота — рядки в D1 `bot_admins` (secret `TELEGRAM_ADMIN_IDS` кодом не використовується):
   `wrangler d1 execute DB --remote [--env <env>] --command "INSERT INTO bot_admins (telegram_user_id, display_name) VALUES (<id>, '<name>')"`.

## Turnstile

Live API перевіряє Turnstile на сервері (`TURNSTILE_BYPASS: "false"`). Потрібні обидва ключі одного віджета (hostname сайту в allowed hostnames):
- Site key → GitHub Environment variable `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (вшивається у frontend під час build);
- Secret key → `wrangler secret put TURNSTILE_SECRET` у `cloudflare-backend` (для staging/production додати `--env <env>`).

CD відмовиться деплоїти, якщо Worker secrets `TURNSTILE_SECRET`, `TELEGRAM_BOT_TOKEN` або `TELEGRAM_WEBHOOK_SECRET` відсутні.

## Telegram бот

- Усі користувачі: `/start`, `/calc` — покроковий розрахунок вікна (конструкція → профіль → склопакет → розміри), ціни з D1 через той самий public cache, що й сайт; `/contacts`.
- Адміни (`bot_admins`): ціни, контакти, заявки, статус доставки, а також калькулятор. Нові заявки надходять у `TELEGRAM_MANAGER_CHAT_ID` і в Notion через outbox/Queue.

## Telegram webhook

Один бот — один webhook. Він має вказувати на API Worker того середовища, яке обслуговує бота (зараз `live`):
`https://vikora-api.vikora-info.workers.dev/internal/telegram/webhook`, `secret_token` = Worker secret `TELEGRAM_WEBHOOK_SECRET`, `allowed_updates=["message","callback_query"]`. Перевірка: `getWebhookInfo` без `last_error_message`. Endpoint не використовується frontend.

## Перевірка після deployment

- `GET /health` повертає 200.
- `GET /api/prices` та `GET /api/contacts` повертають очікувані версії з cache headers.
- Synthetic lead проходить Turnstile, записується один раз при повторному Idempotency-Key і має два outbox events.
- Queue окремо завершує Telegram та Notion deliveries; `/status` показує нуль `failed/dead`.
- Telegram admin команди відхиляють ID, якого немає в `bot_admins`.
- Контакти й ціни після зміни стають видимими не пізніше TTL кешу.

## Rollback

1. Відкотити Worker через Cloudflare deployment history або `wrangler rollback --env <environment>`.
2. Не виконувати destructive D1 downgrade. Міграції мають бути forward-compatible; виправлення додається новою migration.
3. Якщо cutover уже виконано, повернути frontend API URL на перевірений FastAPI endpoint. Python backend і PostgreSQL зберігаються саме для цього перехідного rollback.
4. Після інциденту повторити pending/dead outbox deliveries з Telegram admin dashboard.
