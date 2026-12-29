import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLead } from '../src/db/repositories/leads.repository';
import { listActivePrices } from '../src/db/repositories/public.repository';
import { calculateEstimate, publicPrices } from '../src/services/prices.service';
import { leadText, notifyManager } from '../src/services/telegram.service';
import type { Env } from '../src/types/env';
import { configurationSchema, leadSchema } from '../src/validation';
import { testDatabase } from './helpers/d1';

const open: Array<() => Promise<void>> = [];
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(open.splice(0).map((close) => close())); });

async function lead(withWindow: boolean) {
  const database = await testDatabase();
  open.push(database.close);
  const rows = await listActivePrices(database.db);
  const configuration = withWindow ? configurationSchema.parse({
    profile: 'grand-pro', construction: 'double', sections: 2, opening: ['fixed', 'tilt_turn'], glass_unit: 'energy_saving',
    dimensions: { width_mm: 1400, height_mm: 1200 }, extras: ['warm_edge', 'child_lock'],
  }) : null;
  const input = leadSchema.parse({
    name: 'Олена', phone: '+380671234567', email: null, city: 'Вінниця', preferred_contact: 'phone', contact_handle: '',
    comment: 'Третій поверх', configuration, pricing_version: configuration ? calculateEstimate(configuration, await publicPrices(rows)).pricing_version : null,
    needs_delivery: true, needs_installation: true, consent: true, website: '', turnstile_token: 'local-bypass',
  });
  return (await createLead(database.db, input, 'lead-message-0001', rows)).lead;
}

describe('manager lead message', () => {
  it('sends the calculated window with its size, options, services and price', async () => {
    const row = await lead(true);
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ ok: true, result: { message_id: 7, date: 1, chat: { id: 1, type: 'private' } } }));
    await notifyManager({ TELEGRAM_BOT_TOKEN: '987654321:test-token', TELEGRAM_MANAGER_CHAT_ID: '1' } as unknown as Env, row);
    const { text } = JSON.parse(String(fetchMock.mock.calls[0]![1]!.body)) as { text: string };
    for (const part of [row.public_id, 'Олена', '+380671234567', 'Двостулкове, 1400×1200 мм', 'Відкривання: глуха / поворотно-відкидна',
      'Профіль: LUVIN Grand Pro', 'Склопакет: Енергозберігаючий', 'Опції: тепла дистанційна рамка, дитячий замок',
      `≈ ${row.estimated_product_price_uah} грн`, 'Потрібні послуги: доставка, монтаж', 'Коментар: Третій поверх']) expect(text).toContain(part);
  });

  it('reaches the manager and every active admin once, even when one of them blocked the bot', async () => {
    const row = await lead(false);
    const database = await testDatabase();
    open.push(database.close);
    await database.db.batch([
      database.db.prepare('DELETE FROM bot_admins'),
      database.db.prepare("INSERT INTO bot_admins (telegram_user_id,display_name,active) VALUES (1,'manager',1),(2,'second',1),(3,'former',0),(4,'blocked',1)"),
    ]);
    const chats: string[] = [];
    const reject = new Set(['4']);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const original = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).startsWith('https://api.telegram.org/')) return original(input, init);
      const chat = String((JSON.parse(String(init!.body)) as { chat_id: string }).chat_id);
      chats.push(chat);
      return reject.has(chat) ? Response.json({ ok: false, error_code: 403, description: 'Forbidden' }, { status: 403 })
        : Response.json({ ok: true, result: { message_id: 7, date: 1, chat: { id: 1, type: 'private' } } });
    });
    const env = { DB: database.db, TELEGRAM_BOT_TOKEN: '987654321:test-token', TELEGRAM_MANAGER_CHAT_ID: '1' } as unknown as Env;
    expect(await notifyManager(env, row)).toBe('7');
    expect(chats.sort()).toEqual(['1', '2', '4']);
    ['1', '2'].forEach((chat) => reject.add(chat));
    await expect(notifyManager(env, row)).rejects.toMatchObject({ error_code: 403 });
  });

  it('says when there is no estimate and survives a broken configuration', async () => {
    const row = await lead(false);
    expect(leadText(row)).toContain('Без розрахунку');
    expect(leadText({ ...row, configuration_json: '{}' })).toContain('не вдалося прочитати');
  });
});
