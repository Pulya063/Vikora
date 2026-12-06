import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/index';
import { listActivePrices } from '../src/db/repositories/public.repository';
import { calculateEstimate, publicPrices } from '../src/services/prices.service';
import type { Env } from '../src/types/env';
import { testDatabase } from './helpers/d1';

const open: Array<() => Promise<void>> = [];
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(open.splice(0).map((close) => close())); });

const visitorId = 555000222;

async function environment() {
  const database = await testDatabase();
  open.push(database.close);
  const env = {
    DB: database.db,
    APP_ENV: 'test',
    ALLOWED_ORIGINS: 'http://localhost:3000',
    TURNSTILE_BYPASS: 'true',
    TELEGRAM_BOT_TOKEN: '987654321:test-token',
    TELEGRAM_BOT_USERNAME: 'vikora_admin_bot',
    TELEGRAM_WEBHOOK_SECRET: 'webhook-secret',
    PUBLIC_SITE_URL: 'https://vikora.example',
  } as unknown as Env;
  return { ...database, env };
}

describe('Telegram window calculator', () => {
  it('lets a regular user calculate a window price with buttons and a size reply', async () => {
    const { db, env } = await environment();
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({
      ok: true, result: { message_id: 1, date: 1, chat: { id: visitorId, type: 'private' }, text: 'ok' },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const sentCalls = () => fetchMock.mock.calls.map(([input, init]) => ({
      method: String(input).split('/').pop(),
      body: JSON.parse(String((init as RequestInit).body)) as { text?: string; reply_markup?: { inline_keyboard: Array<Array<{ text: string; callback_data?: string; url?: string }>> } },
    }));
    let updateId = 2000;
    const from = { id: visitorId, is_bot: false, first_name: 'Visitor' };
    const chat = { id: visitorId, type: 'private' };
    const send = (payload: Record<string, unknown>) => app.request('/internal/telegram/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-telegram-bot-api-secret-token': 'webhook-secret' },
      body: JSON.stringify({ update_id: ++updateId, ...payload }),
    }, env);
    const message = (text: string) => send({ message: { message_id: updateId, date: 1, chat, from, text } });
    const press = (data: string) => send({ callback_query: { id: `cb${updateId}`, from, chat_instance: 'ci', data, message: { message_id: 1, date: 1, chat, from } } });

    expect((await message('/calc')).status).toBe(200);
    expect(sentCalls().at(-1)!.body.text).toContain('Крок 1/4');
    expect((await press('calc:c:double')).status).toBe(200);
    expect(sentCalls().filter((call) => call.method === 'sendMessage').at(-1)!.body.text).toContain('Крок 2/4');
    expect((await press('calc:p:double:0')).status).toBe(200);
    expect((await press('calc:g:double:0:energy_saving')).status).toBe(200);
    expect(sentCalls().filter((call) => call.method === 'sendMessage').at(-1)!.body.text).toContain('Крок 4/4');

    expect((await message('abc')).status).toBe(200);
    expect(sentCalls().at(-1)!.body.text).toContain('ширина×висота');
    expect((await message('1400 x 1200')).status).toBe(200);

    const result = sentCalls().at(-1)!.body;
    const expected = calculateEstimate({
      product_type: 'window', profile: 'grand-pro', dimensions: { width_mm: 1400, height_mm: 1200 }, construction: 'double', sections: 2,
      opening: ['fixed', 'tilt_turn'], glass_unit: 'energy_saving', color: 'white', extras: [], services_requested: { delivery: false, installation: false },
    }, await publicPrices(await listActivePrices(db)));
    expect(result.text).toContain(`≈ ${expected.estimated_product_price_uah.toLocaleString('uk-UA')} грн`);
    expect(result.reply_markup!.inline_keyboard.flat().map((button) => button.url ?? button.callback_data)).toEqual([
      'req:start', 'https://vikora.example/calculator?profile=grand-pro&w=1400&h=1200&s=2', 'calc:start',
    ]);
    // The size step is finished: the estimate is kept for a lead request; no admin data is exposed.
    expect(await db.prepare('SELECT state FROM bot_sessions WHERE telegram_user_id=?').bind(visitorId).first()).toMatchObject({ state: 'calc_done' });
    expect(await db.prepare('SELECT count(*) AS n FROM bot_admins').first()).toMatchObject({ n: 0 });
  });

  it('rejects sizes outside the website limits and stale callback data', async () => {
    const { env } = await environment();
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({
      ok: true, result: true,
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    let updateId = 3000;
    const from = { id: visitorId, is_bot: false, first_name: 'Visitor' };
    const chat = { id: visitorId, type: 'private' };
    const send = (payload: Record<string, unknown>) => app.request('/internal/telegram/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-telegram-bot-api-secret-token': 'webhook-secret' },
      body: JSON.stringify({ update_id: ++updateId, ...payload }),
    }, env);
    const lastText = () => JSON.parse(String((fetchMock.mock.calls.at(-1)![1] as RequestInit).body)) as { text: string };

    await send({ callback_query: { id: 'x', from, chat_instance: 'ci', data: 'calc:g:triple:0:energy_saving', message: { message_id: 1, date: 1, chat, from } } });
    await send({ message: { message_id: 2, date: 1, chat, from, text: '900x1200' } });
    expect(lastText().text).toContain('Ширина однієї секції');
    await send({ callback_query: { id: 'y', from, chat_instance: 'ci', data: 'calc:g:bogus:9:x', message: { message_id: 1, date: 1, chat, from } } });
    expect(lastText().text).toContain('застарів');
  });
});
