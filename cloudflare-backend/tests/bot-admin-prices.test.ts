import { afterEach, describe, expect, it, vi } from 'vitest';
import { calculatePrice, PricingInputError } from '../../shared/pricing';
import { app } from '../src/index';
import type { Env } from '../src/types/env';
import { testDatabase } from './helpers/d1';

const open: Array<() => Promise<void>> = [];
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(open.splice(0).map((close) => close())); });

const adminId = 777000111;
const from = { id: adminId, is_bot: false, first_name: 'Admin' };
const chat = { id: adminId, type: 'private' };
type Sent = { text?: string; reply_markup?: { inline_keyboard?: Array<Array<{ text: string; callback_data?: string }>> } };

async function harness() {
  const database = await testDatabase();
  open.push(database.close);
  await database.db.prepare('INSERT INTO bot_admins(telegram_user_id,display_name) VALUES (?,?)').bind(adminId, 'Admin').run();
  const env = {
    DB: database.db, APP_ENV: 'test', ALLOWED_ORIGINS: 'http://localhost:3000', TURNSTILE_BYPASS: 'true',
    TELEGRAM_BOT_TOKEN: '987654321:test-token', TELEGRAM_BOT_USERNAME: 'vikora_admin_bot', TELEGRAM_WEBHOOK_SECRET: 'webhook-secret',
    TELEGRAM_MANAGER_CHAT_ID: '111222333', PUBLIC_SITE_URL: 'https://vikora.example',
  } as unknown as Env;
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({
    ok: true, result: { message_id: 1, date: 1, chat, text: 'ok' },
  }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  const sent = () => fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/sendMessage'))
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)) as Sent);
  const last = () => sent().at(-1)!;
  const buttons = (message: Sent) => message.reply_markup?.inline_keyboard?.flat() ?? [];
  let updateId = 9000;
  const send = (payload: Record<string, unknown>) => app.request('/internal/telegram/webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-telegram-bot-api-secret-token': 'webhook-secret' },
    body: JSON.stringify({ update_id: ++updateId, ...payload }),
  }, env);
  const message = async (text: string) => {
    const entities = text.startsWith('/') ? [{ type: 'bot_command', offset: 0, length: text.split(' ', 1)[0]!.length }] : undefined;
    expect((await send({ message: { message_id: updateId + 1, date: 1, chat, from, text, ...(entities ? { entities } : {}) } })).status).toBe(200);
  };
  const press = async (data: string) => expect((await send({ callback_query: { id: `cb${updateId}`, from, chat_instance: 'ci', data, message: { message_id: 1, date: 1, chat, from } } })).status).toBe(200);
  const prices = async () => (await (await app.request('/api/prices', {}, env)).json()) as { rules: Record<string, Record<string, number>> };
  return { db: database.db, sent, last, buttons, message, press, prices };
}

describe('Telegram admin price positions', () => {
  it('removes the visitor keyboard for admins and answers no calculator action', async () => {
    const { last, sent, message, press } = await harness();
    await message('/start');
    expect(sent().some((item) => (item.reply_markup as { remove_keyboard?: boolean } | undefined)?.remove_keyboard)).toBe(true);
    for (const text of ['/calc', '🧮 Калькулятор']) {
      await message(text);
      expect(last().text).toBe('Скористайтеся /start.');
    }
    const before = sent().length;
    await press('calc:start');
    expect(sent()).toHaveLength(before);
  });

  it('drops the calculator button from the admin dashboard and offers the developer list', async () => {
    const { last, buttons, message } = await harness();
    await message('/start');
    const data = buttons(last()).map((button) => button.callback_data);
    expect(data).not.toContain('calc:start');
    expect(data).toEqual(expect.arrayContaining(['menu:prices', 'menu:dev']));
  });

  it('adds a position the site does not know yet without errors and lists it for the developer', async () => {
    const { db, last, buttons, message, press, prices } = await harness();
    await press('menu:prices');
    expect(buttons(last()).map((button) => button.callback_data)).toEqual(expect.arrayContaining(['padd:start', 'prem:start']));
    await press('padd:start');
    await press('padd:cat:accessory');
    await message('Ламінація');
    expect(last().text).toContain('у гривнях');
    await message('1500');
    const confirm = buttons(last()).find((button) => button.callback_data?.startsWith('confirm:padd:'))!.callback_data!;
    await press(confirm);
    expect(last().text).toContain('з’явиться, коли розробник');

    expect(await db.prepare("SELECT key,label,value_micros,unit,active FROM prices WHERE category='accessory' AND label='Ламінація'").first())
      .toEqual({ key: 'laminatsiia', label: 'Ламінація', value_micros: 1_500_000_000, unit: 'UAH', active: 1 });
    expect((await db.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action='price.added'").first<{ count: number }>())?.count).toBe(1);
    // Served to the site, which simply ignores keys it does not render yet.
    expect((await prices()).rules.accessory?.laminatsiia).toBe(1500);
    const before = (await db.prepare('SELECT COUNT(*) AS count FROM prices').first<{ count: number }>())?.count;
    await press(confirm); // a replayed confirmation changes nothing
    expect((await db.prepare('SELECT COUNT(*) AS count FROM prices').first<{ count: number }>())?.count).toBe(before);
    expect((await db.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action='price.added'").first<{ count: number }>())?.count).toBe(1);

    await press('menu:dev');
    expect(last().text).toContain('Опції: Ламінація — 1500 грн (ключ accessory:laminatsiia)');
    expect(last().text).toContain('➕ Додано accessory:laminatsiia');
    await press('menu:prices');
    expect(buttons(last()).some((button) => button.text.startsWith('🆕 Ламінація'))).toBe(true);
  });

  it('removes a position from the site, keeps the last one of a category and restores it by name', async () => {
    const { db, last, buttons, message, press, prices } = await harness();
    const solar = await db.prepare("SELECT id FROM prices WHERE category='glass' AND key='solar_control'").first<{ id: number }>();
    await press('prem:start');
    await press(`prem:${solar!.id}`);
    await press(buttons(last()).find((button) => button.callback_data?.startsWith('confirm:prem:'))!.callback_data!);
    expect(last().text).toContain('прибрано');
    const served = await prices();
    expect(served.rules.glass?.solar_control).toBeUndefined();

    // Calculators: a removed position is a user-fixable choice, not a service failure.
    const config = { product_type: 'window', profile: 'grand-pro', dimensions: { width_mm: 1400, height_mm: 1200 }, construction: 'double', sections: 2,
      opening: ['fixed', 'tilt_turn'], glass_unit: 'solar_control', color: 'white', extras: [], services_requested: { delivery: false, installation: false } } as const;
    expect(() => calculatePrice({ ...config, opening: [...config.opening], extras: [] }, { currency: 'UAH', is_mock: false, pricing_version: '0'.repeat(16), rules: served.rules }))
      .toThrow(PricingInputError);
    // The visitor calculator no longer offers it.
    await db.prepare('DELETE FROM bot_admins').run();
    await press('calc:p:double:0');
    const offered = buttons(last()).map((button) => button.callback_data);
    expect(offered).toContain('calc:g:double:0:energy_saving');
    expect(offered).not.toContain('calc:g:double:0:solar_control');
    await db.prepare('INSERT INTO bot_admins(telegram_user_id,display_name) VALUES (?,?)').bind(adminId, 'Admin').run();

    await press('menu:dev');
    expect(last().text).toMatch(/Прибрані позиції[^]*Склопакет: Сонцезахисний/);

    // The last position of a category cannot be removed.
    await db.prepare("UPDATE prices SET active=0 WHERE category='construction' AND key<>'fixed'").run();
    const lastOne = await db.prepare("SELECT id FROM prices WHERE category='construction' AND key='fixed'").first<{ id: number }>();
    await press(`prem:${lastOne!.id}`);
    await press(buttons(last()).find((button) => button.callback_data?.startsWith('confirm:prem:'))!.callback_data!);
    expect(last().text).toContain('остання позиція');

    // Re-adding by the same name brings the original key back to the site.
    await press('padd:cat:glass');
    await message('Сонцезахисний');
    expect(last().text).toContain('Коефіцієнт');
    await message('1.3');
    await press(buttons(last()).find((button) => button.callback_data?.startsWith('confirm:padd:'))!.callback_data!);
    expect(last().text).toContain('знову показується');
    expect((await prices()).rules.glass?.solar_control).toBe(1.3);
  });
});
