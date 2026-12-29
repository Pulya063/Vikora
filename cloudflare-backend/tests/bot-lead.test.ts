import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/index';
import type { Env } from '../src/types/env';
import { testDatabase } from './helpers/d1';

const open: Array<() => Promise<void>> = [];
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(open.splice(0).map((close) => close())); });

const visitorId = 555000333;
const from = { id: visitorId, is_bot: false, first_name: 'Олена', username: 'olena_v' };
const chat = { id: visitorId, type: 'private' };

async function harness(startId: number) {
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
    TELEGRAM_MANAGER_CHAT_ID: '111222333',
    PUBLIC_SITE_URL: 'https://vikora.example',
  } as unknown as Env;
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({
    ok: true, result: { message_id: 1, date: 1, chat: { id: visitorId, type: 'private' }, text: 'ok' },
  }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  type Sent = { chat_id?: number | string; text?: string; reply_markup?: { keyboard?: Array<Array<{ text: string; request_contact?: boolean; web_app?: { url: string } }>>; inline_keyboard?: Array<Array<{ callback_data?: string }>> } };
  const sent = () => fetchMock.mock.calls
    .filter(([input]) => String(input).endsWith('/sendMessage'))
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)) as Sent);
  let updateId = startId;
  const send = (payload: Record<string, unknown>) => app.request('/internal/telegram/webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-telegram-bot-api-secret-token': 'webhook-secret' },
    body: JSON.stringify({ update_id: ++updateId, ...payload }),
  }, env);
  const message = (extra: Record<string, unknown>) => send({ message: { message_id: updateId + 1, date: 1, chat, from, ...extra } });
  const press = (data: string) => send({ callback_query: { id: `cb${updateId}`, from, chat_instance: 'ci', data, message: { message_id: 1, date: 1, chat, from } } });
  return { db: database.db, sent, message, press };
}

describe('Telegram lead requests', () => {
  it('turns an ordinary chat message into a lead with name and shared contact', async () => {
    const { db, sent, message } = await harness(5000);

    expect((await message({ text: '/start' })).status).toBe(200);
    const start = sent().at(-1)!;
    expect(start.reply_markup!.keyboard!.flat()).toEqual(expect.arrayContaining([
      expect.objectContaining({ text: '🧮 Калькулятор', web_app: { url: 'https://vikora.example/tg/calculator' } }),
      expect.objectContaining({ text: '📝 Залишити заявку' }),
    ]));

    expect((await message({ text: 'Потрібно 3 вікна в квартиру, коли можливий замір?' })).status).toBe(200);
    expect(sent().at(-1)!.text).toContain('Як до вас звертатися?');
    expect((await message({ text: 'Олена' })).status).toBe(200);
    expect(sent().at(-1)!.reply_markup!.keyboard!.flat()).toEqual(expect.arrayContaining([expect.objectContaining({ request_contact: true })]));

    // Someone else's contact card is refused.
    await message({ contact: { phone_number: '380501112233', first_name: 'Інший', user_id: 42 } });
    expect(sent().at(-1)!.text).toContain('власний номер');
    expect((await message({ contact: { phone_number: '380671234567', first_name: 'Олена', user_id: visitorId } })).status).toBe(200);

    const lead = await db.prepare('SELECT * FROM leads').first<Record<string, unknown>>();
    expect(lead).toMatchObject({ name: 'Олена', phone: '+380671234567', preferred_contact: 'Telegram', contact_handle: '@olena_v', configuration_json: null });
    expect(String(lead!.comment)).toContain('Потрібно 3 вікна');
    expect(await db.prepare("SELECT count(*) AS n FROM outbox_events WHERE aggregate_id=?").bind(lead!.id).first()).toMatchObject({ n: 2 });
    expect(sent().at(-1)!.text).toContain(`Заявку ${String(lead!.public_id)} прийнято`);

    // A follow-up message goes to the manager chat instead of creating a second lead.
    await message({ text: 'Краще телефонуйте після 18:00' });
    expect(await db.prepare('SELECT count(*) AS n FROM leads').first()).toMatchObject({ n: 1 });
    expect(sent().some((body) => body.chat_id === '111222333' && body.text?.includes('Краще телефонуйте після 18:00'))).toBe(true);
  });

  it('prices the Mini App result and attaches it to the lead', async () => {
    const { db, sent, message, press } = await harness(6000);
    const configuration = {
      product_type: 'window', profile: 'grand-pro', dimensions: { width_mm: 1400, height_mm: 1200 }, construction: 'double', sections: 2,
      opening: ['fixed', 'tilt_turn'], glass_unit: 'energy_saving', color: 'white', extras: [], services_requested: { delivery: false, installation: true },
    };
    expect((await message({ web_app_data: { data: JSON.stringify({ v: 1, configuration }), button_text: '🧮 Калькулятор' } })).status).toBe(200);
    expect(sent().at(-2)!.text).toContain('Орієнтовна вартість вікна');
    expect(sent().at(-2)!.reply_markup!.inline_keyboard!.flat()[0]!.callback_data).toBe('req:start');
    // The name comes from the Telegram profile, so one tap on the phone button is enough.
    expect(sent().at(-1)!.text).toContain('заявку з цим розрахунком');
    expect(sent().at(-1)!.reply_markup!.keyboard!.flat()).toEqual(expect.arrayContaining([expect.objectContaining({ request_contact: true })]));
    await message({ contact: { phone_number: '380671234567', first_name: 'Олена', user_id: visitorId } });
    const quick = await db.prepare('SELECT * FROM leads').first<Record<string, unknown>>();
    expect(quick).toMatchObject({ name: 'Олена', phone: '+380671234567', needs_installation: 1 });
    expect(JSON.parse(String(quick!.configuration_json))).toMatchObject({ dimensions: { width_mm: 1400, height_mm: 1200 } });
    await db.batch([db.prepare('DELETE FROM outbox_events'), db.prepare('DELETE FROM leads')]);

    // The button under the estimate keeps the calculation while the bot waits for a phone and after a cancel.
    await message({ web_app_data: { data: JSON.stringify({ v: 1, configuration }), button_text: '🧮 Калькулятор' } });
    await press('req:start');
    expect(sent().at(-1)!.text).toContain('з вашим розрахунком');
    await message({ text: 'Скасувати' });
    expect(sent().at(-1)!.text).toContain('скасовано');
    await press('req:start');
    expect(sent().at(-1)!.text).toContain('з вашим розрахунком');
    await message({ text: 'Олена' });
    await message({ text: '067 123 45 67' });
    const lead = await db.prepare('SELECT * FROM leads').first<Record<string, unknown>>();
    expect(lead).toMatchObject({ phone: '+380671234567', needs_installation: 1 });
    expect(JSON.parse(String(lead!.configuration_json))).toMatchObject({ profile: 'grand-pro', dimensions: { width_mm: 1400, height_mm: 1200 } });
    expect(Number(lead!.estimated_product_price_uah)).toBeGreaterThan(0);

    // Invalid Mini App data is rejected with the validation message.
    await message({ web_app_data: { data: JSON.stringify({ configuration: { ...configuration, sections: 3 } }), button_text: 'x' } });
    expect(sent().at(-1)!.text).toContain('Кількість секцій');
  });
});
