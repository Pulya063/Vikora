import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/index';
import type { Env } from '../src/types/env';
import { testDatabase } from './helpers/d1';

const open: Array<() => Promise<void>> = [];
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(open.splice(0).map((close) => close())); });

const visitorId = 555000444;
const from = { id: visitorId, is_bot: false, first_name: 'Мallory', username: 'mallory' };
const chat = { id: visitorId, type: 'private' };

async function harness(startId: number) {
  const database = await testDatabase();
  open.push(database.close);
  const env = {
    DB: database.db, APP_ENV: 'test', ALLOWED_ORIGINS: 'http://localhost:3000', TURNSTILE_BYPASS: 'true',
    TELEGRAM_BOT_TOKEN: '987654321:test-token', TELEGRAM_BOT_USERNAME: 'vikora_admin_bot', TELEGRAM_WEBHOOK_SECRET: 'webhook-secret',
    TELEGRAM_MANAGER_CHAT_ID: '111222333', PUBLIC_SITE_URL: 'https://vikora.example',
  } as unknown as Env;
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({
    ok: true, result: { message_id: 1, date: 1, chat, text: 'ok' },
  }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  const toManager = () => fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/sendMessage'))
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)) as { chat_id: number | string; text: string })
    .filter((item) => String(item.chat_id) === '111222333');
  let updateId = startId;
  const message = async (text: string) => {
    const response = await app.request('/internal/telegram/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-telegram-bot-api-secret-token': 'webhook-secret' },
      body: JSON.stringify({ update_id: ++updateId, message: { message_id: updateId, date: 1, chat, from, text } }),
    }, env);
    expect(response.status).toBe(200);
  };
  const lead = (key: string, extra: Record<string, unknown> = {}) => app.request('/api/leads', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify({ name: 'Attacker', phone: '+380671234567', consent: true, turnstile_token: 'x', ...extra }),
  }, env);
  const count = async () => (await database.db.prepare('SELECT COUNT(*) AS n FROM leads').first<{ n: number }>())!.n;
  return { db: database.db, message, lead, count, toManager };
}

describe('abuse of the public bot and lead API', () => {
  it('does not let the website API occupy idempotency keys of Telegram leads', async () => {
    const { lead, count } = await harness(100);
    expect((await lead('telegram-update-103')).status).toBe(422);
    expect(await count()).toBe(0);
  });

  it('limits leads created by one Telegram user', async () => {
    const { message, count } = await harness(200);
    for (let index = 0; index < 8; index += 1) {
      await message('📝 Залишити заявку'); await message('Mallory'); await message('+380671234567');
    }
    expect(await count()).toBe(5);
  });

  it('limits follow-up messages forwarded to the manager', async () => {
    const { message, toManager } = await harness(300);
    await message('📝 Залишити заявку'); await message('Mallory'); await message('+380671234567');
    for (let index = 0; index < 25; index += 1) await message(`spam ${index}`);
    expect(toManager()).toHaveLength(20);
  });

  it('does not attach chat messages to a website lead that merely claims the same Telegram handle', async () => {
    const { message, lead, toManager } = await harness(400);
    expect((await lead('website-lead-0001', { preferred_contact: 'Telegram', contact_handle: '@mallory' })).status).toBe(201);
    await message('Приватне питання');
    expect(toManager()).toHaveLength(0);
  });
});
