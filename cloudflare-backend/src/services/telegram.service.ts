import { Bot, Context, InlineKeyboard } from 'grammy';
import { CALC_START, configurationLines, handleCalculator, LEAD_START } from '../bot/calculator';
import { BUTTONS, handleLead, mainKeyboard } from '../bot/lead';
import { SITE_POSITIONS } from '../../../shared/pricing';
import { contactKeySchema, contactSessionSchema, contactValueSchemas, parsePriceValue, positionKey, positionLabelSchema, priceAddSessionSchema, priceRemoveSessionSchema, priceSessionSchema } from '../bot/validation';
import {
  addPrice, advanceSession, allPrices, changeContact, changePrice, COEFFICIENT_CATEGORIES, contactRows, EDITABLE_PRICE_CATEGORIES, getSession, inactivePrices,
  isAdmin, priceById, recentPriceChanges, removePrice, resetLeadDeliveries, saveSession, systemStatus,
} from '../db/repositories/admin.repository';
import type { LeadRow, PriceRow } from '../db/schema';
import { recentLeads, updateLeadStatus } from '../db/repositories/leads.repository';
import type { Env } from '../types/env';
import type { Configuration } from '../validation';

const leadStatuses = ['NEW', 'CONTACTED', 'QUALIFIED', 'CLOSED', 'SPAM'] as const;

function dashboard() {
  return new InlineKeyboard().text('Ціни', 'menu:prices').text('Контакти', 'menu:contacts').row()
    .text('Заявки', 'menu:leads').text('Статус', 'menu:status').row()
    .text('🛠 Для розробника', 'menu:dev');
}

const CATEGORY_LABELS: Record<string, string> = {
  base: 'Базові', construction: 'Конструкція', profile: 'Профіль', glass: 'Склопакет', opening: 'Відкривання', accessory: 'Опції',
};
const onSite = (row: Pick<PriceRow, 'category' | 'key'>) => SITE_POSITIONS[row.category]?.includes(row.key) ?? false;
const priceText = (row: Pick<PriceRow, 'category' | 'value_micros'>) =>
  `${row.value_micros / 1_000_000}${COEFFICIENT_CATEGORIES.includes(row.category) ? ' ×' : ' грн'}`;
const newNonce = () => crypto.randomUUID().replaceAll('-', '').slice(0, 12);

const CHANGE_LABELS: Record<string, string> = { 'price.added': '➕ Додано', 'price.removed': '➖ Прибрано', 'price.changed': '✏️ Змінено' };
function describeChange(change: { action: string; entity_id: string; new_value_json: string | null; old_value_json: string | null; created_at: string }): string {
  let details = '';
  try {
    const next = JSON.parse(change.new_value_json ?? '{}') as { label?: string; value_micros?: number };
    const old = JSON.parse(change.old_value_json ?? '{}') as { label?: string; value_micros?: number };
    const label = next.label ?? old.label;
    if (change.action === 'price.changed' && old.value_micros !== undefined && next.value_micros !== undefined) details = `${old.value_micros / 1_000_000} → ${next.value_micros / 1_000_000}`;
    else if (label) details = `«${label}»${next.value_micros !== undefined ? ` ${next.value_micros / 1_000_000}` : ''}`;
  } catch { /* keep the bare line */ }
  return `${change.created_at.slice(0, 16).replace('T', ' ')} ${CHANGE_LABELS[change.action] ?? change.action} ${change.entity_id} ${details}`.trim();
}

function parseData(session: { data_json: string }): Record<string, unknown> {
  try { return JSON.parse(session.data_json) as Record<string, unknown>; } catch { return {}; }
}

const ADMIN_COMMANDS = ['/prices', '/leads', '/status', '/cancel'];
const PUBLIC_CONTACT_LABELS: Record<string, string> = { phone: 'Телефон', email: 'Email', address: 'Адреса' };

function publicKeyboard(): InlineKeyboard {
  return new InlineKeyboard().text('Розрахувати вікно', CALC_START).row()
    .text('Залишити заявку', LEAD_START).row()
    .text('Контакти', 'public:contacts');
}

async function publicContactsText(env: Env): Promise<string> {
  const rows = await contactRows(env.DB);
  const lines = rows
    .filter((row) => row.value && PUBLIC_CONTACT_LABELS[row.key])
    .map((row) => `${PUBLIC_CONTACT_LABELS[row.key]}: ${row.value}`);
  return lines.length ? `Контакти VIKORA\n\n${lines.join('\n')}` : 'Контакти скоро з’являться. Залиште заявку на сайті — ми зв’яжемося з вами.';
}

/** Replies for users who are not in bot_admins. Never exposes admin data or actions. */
async function handlePublic(env: Env, ctx: Context): Promise<void> {
  if (ctx.callbackQuery) {
    if (ctx.callbackQuery.data === 'public:contacts') {
      await ctx.reply(await publicContactsText(env), { reply_markup: publicKeyboard() });
      await ctx.answerCallbackQuery();
    } else {
      await ctx.answerCallbackQuery('Ця дія доступна лише адміністраторам.');
    }
    return;
  }
  const text = ctx.message?.text?.trim() ?? '';
  const command = text.startsWith('/') ? text.split(/[\s@]/, 1)[0]!.toLowerCase() : '';
  if (command === '/contacts' || text === BUTTONS.contacts) {
    await ctx.reply(await publicContactsText(env), { reply_markup: publicKeyboard() });
  } else if (ADMIN_COMMANDS.includes(command)) {
    await ctx.reply('Ця команда доступна лише адміністраторам.', { reply_markup: publicKeyboard() });
  } else if (command === '/start') {
    await ctx.reply('Вітаємо у VIKORA! Металопластикові вікна та двері у Гайсинському районі.\n\n🧮 Калькулятор — розрахунок вартості вікна.\n📝 Залишити заявку — або просто напишіть своє питання сюди в чат, і ми передамо його менеджеру.', { reply_markup: mainKeyboard(env) });
  } else {
    await ctx.reply('Я бот VIKORA. Напишіть своє питання текстом — ми передамо його менеджеру — або оберіть дію нижче.', { reply_markup: publicKeyboard() });
  }
}

export function createAdminBot(env: Env): Bot {
  if (!env.TELEGRAM_BOT_TOKEN) throw new Error('telegram_not_configured');
  const [botId, username] = [env.TELEGRAM_BOT_TOKEN.split(':', 1)[0], env.TELEGRAM_BOT_USERNAME];
  if (!botId || !/^\d+$/.test(botId) || !username || !/^[A-Za-z0-9_]{5,32}$/.test(username)) throw new Error('telegram_bot_identity_not_configured');
  const bot = new Bot(env.TELEGRAM_BOT_TOKEN, {
    botInfo: {
      id: Number(botId), is_bot: true, first_name: 'VIKORA Admin', username,
      can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false,
      can_connect_to_business: false, has_main_web_app: false, has_topics_enabled: false,
      allows_users_to_create_topics: false, can_manage_bots: false, supports_join_request_queries: false,
    },
    client: { timeoutSeconds: 15, fetch: (input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init) },
  });
  bot.catch(({ error }) => { throw error; });
  bot.use(async (ctx, next) => {
    if (ctx.chat?.type !== 'private' || !ctx.from || ctx.chat.id !== ctx.from.id) return;
    const admin = await isAdmin(env.DB, ctx.from.id);
    // The window calculator is for visitors only.
    if (!admin && await handleCalculator(env, ctx)) return;
    // Lead requests via chat; plain text starts a lead only for visitors (admins keep their dashboard input).
    if (await handleLead(env, ctx, { allowFreeText: !admin })) return;
    // Admins get the closed dashboard below; everyone else only the public replies.
    if (admin) { await next(); return; }
    await handlePublic(env, ctx);
  });

  const showPrices = async (ctx: Context) => {
    const rows = await allPrices(env.DB);
    const keyboard = new InlineKeyboard();
    rows.forEach((row, index) => { keyboard.text(`${onSite(row) ? '' : '🆕 '}${row.label}: ${row.value_micros / 1_000_000}`, `price:${row.id}`); if (index % 2 === 1) keyboard.row(); });
    keyboard.row().text('➕ Додати позицію', 'padd:start').text('➖ Прибрати позицію', 'prem:start').row().text('🛠 Для розробника', 'menu:dev');
    await ctx.reply('Оберіть ціну для зміни або додайте / приберіть позицію.\n🆕 — збережено, але ще не показується на сайті (чекає розробника).', { reply_markup: keyboard });
  };
  // Developer view: what the admin changed that the site code does not reflect yet.
  const showDeveloper = async (ctx: Context) => {
    const [active, inactive, changes] = await Promise.all([allPrices(env.DB), inactivePrices(env.DB), recentPriceChanges(env.DB, 10)]);
    const pending = active.filter((row) => !onSite(row));
    const activeKeys = new Set(active.map((row) => `${row.category}:${row.key}`));
    const hidden = Object.entries(SITE_POSITIONS).flatMap(([category, keys]) => keys.filter((key) => !activeKeys.has(`${category}:${key}`))
      .map((key) => inactive.find((row) => row.category === category && row.key === key)?.label ?? key)
      .map((label) => `• ${CATEGORY_LABELS[category] ?? category}: ${label}`));
    const lines = [
      '🛠 Оновлення цін і позицій (для розробника)',
      '',
      '🆕 Нові позиції — збережені, але калькулятор сайту їх ще не показує:',
      ...(pending.length ? pending.map((row) => `• ${CATEGORY_LABELS[row.category] ?? row.category}: ${row.label} — ${priceText(row)} (ключ ${row.category}:${row.key})`) : ['— немає']),
      '',
      '🙈 Прибрані позиції — приховані на сайті й у боті:',
      ...(hidden.length ? hidden : ['— немає']),
      '',
      '🕓 Останні зміни:',
      ...(changes.length ? changes.map(describeChange) : ['— немає']),
    ];
    await ctx.reply(lines.join('\n').slice(0, 4000), { reply_markup: new InlineKeyboard().text('Ціни', 'menu:prices') });
  };
  const showContacts = async (ctx: Context) => {
    const rows = await contactRows(env.DB);
    const keyboard = new InlineKeyboard();
    rows.forEach((row) => keyboard.text(`${row.key}: ${row.value ?? '—'}`, `contact:${row.key}`).row());
    await ctx.reply('Оберіть контакт:', { reply_markup: keyboard });
  };
  const showLeads = async (ctx: Context) => {
    const leads = await recentLeads(env.DB, 10);
    if (!leads.length) { await ctx.reply('Заявок ще немає.'); return; }
    const keyboard = new InlineKeyboard();
    leads.forEach((lead) => keyboard.text(`${lead.public_id} · ${lead.status}`, `lead:${lead.id}`).row());
    await ctx.reply(leads.map((lead) => `${lead.public_id} · ${lead.name} · ${lead.phone} · ${lead.status}`).join('\n'), { reply_markup: keyboard });
  };
  const showStatus = async (ctx: Context) => {
    const status = await systemStatus(env.DB);
    await ctx.reply(`Worker: OK\nOutbox pending: ${status.pending ?? 0}\nFailed: ${status.failed ?? 0}\nDead: ${status.dead ?? 0}`);
  };

  bot.command('start', async (ctx) => {
    await saveSession(env.DB, ctx.from!.id, 'menu', {});
    // Drops the visitor keyboard («Калькулятор») left from before the user became an admin.
    await ctx.reply('Панель адміністратора VIKORA', { reply_markup: { remove_keyboard: true } });
    await ctx.reply('Оберіть розділ:', { reply_markup: dashboard() });
  });
  bot.command('prices', async (ctx) => { await saveSession(env.DB, ctx.from!.id, 'menu', {}); await showPrices(ctx); });
  bot.command('contacts', async (ctx) => { await saveSession(env.DB, ctx.from!.id, 'menu', {}); await showContacts(ctx); });
  bot.command('leads', async (ctx) => { await saveSession(env.DB, ctx.from!.id, 'menu', {}); await showLeads(ctx); });
  bot.command('status', async (ctx) => { await saveSession(env.DB, ctx.from!.id, 'menu', {}); await showStatus(ctx); });
  bot.command('cancel', async (ctx) => { await saveSession(env.DB, ctx.from!.id, 'menu', {}); await ctx.reply('Дію скасовано.', { reply_markup: dashboard() }); });
  bot.callbackQuery('menu:prices', async (ctx) => { await saveSession(env.DB, ctx.from.id, 'menu', {}); await showPrices(ctx); await ctx.answerCallbackQuery(); });
  bot.callbackQuery('menu:contacts', async (ctx) => { await saveSession(env.DB, ctx.from.id, 'menu', {}); await showContacts(ctx); await ctx.answerCallbackQuery(); });
  bot.callbackQuery('menu:leads', async (ctx) => { await saveSession(env.DB, ctx.from.id, 'menu', {}); await showLeads(ctx); await ctx.answerCallbackQuery(); });
  bot.callbackQuery('menu:dev', async (ctx) => { await saveSession(env.DB, ctx.from.id, 'menu', {}); await showDeveloper(ctx); await ctx.answerCallbackQuery(); });

  bot.callbackQuery('padd:start', async (ctx) => {
    await saveSession(env.DB, ctx.from.id, 'menu', {});
    const keyboard = new InlineKeyboard();
    EDITABLE_PRICE_CATEGORIES.forEach((category, index) => { keyboard.text(CATEGORY_LABELS[category] ?? category, `padd:cat:${category}`); if (index % 2 === 1) keyboard.row(); });
    keyboard.row().text('Скасувати', 'menu:prices');
    await ctx.reply('Нова позиція. Оберіть розділ:', { reply_markup: keyboard });
    await ctx.answerCallbackQuery();
  });
  bot.callbackQuery(/^padd:cat:(construction|profile|glass|opening|accessory)$/, async (ctx) => {
    await saveSession(env.DB, ctx.from.id, 'price_add_label', { category: ctx.match[1] }, newNonce());
    await ctx.reply(`Розділ «${CATEGORY_LABELS[ctx.match[1]!]}». Надішліть назву нової позиції (2–60 символів):`);
    await ctx.answerCallbackQuery();
  });
  bot.callbackQuery('prem:start', async (ctx) => {
    await saveSession(env.DB, ctx.from.id, 'menu', {});
    const rows = (await allPrices(env.DB)).filter((row) => (EDITABLE_PRICE_CATEGORIES as readonly string[]).includes(row.category));
    const keyboard = new InlineKeyboard();
    rows.forEach((row, index) => { keyboard.text(`${CATEGORY_LABELS[row.category]}: ${row.label}`, `prem:${row.id}`); if (index % 2 === 1) keyboard.row(); });
    keyboard.row().text('Скасувати', 'menu:prices');
    await ctx.reply('Яку позицію прибрати з сайту? Її можна буде повернути, додавши знову з тією ж назвою.', { reply_markup: keyboard });
    await ctx.answerCallbackQuery();
  });
  bot.callbackQuery(/^prem:(\d+)$/, async (ctx) => {
    const row = await priceById(env.DB, Number(ctx.match[1]));
    if (!row || !(EDITABLE_PRICE_CATEGORIES as readonly string[]).includes(row.category)) { await ctx.answerCallbackQuery('Позицію не знайдено'); return; }
    const nonce = newNonce();
    await saveSession(env.DB, ctx.from.id, 'price_remove_confirm', { id: row.id, version: row.version, label: row.label }, nonce);
    await ctx.reply(`Прибрати «${row.label}» (${CATEGORY_LABELS[row.category]}) з сайту й калькулятора?`,
      { reply_markup: new InlineKeyboard().text('Прибрати', `confirm:prem:${nonce}`).text('Скасувати', 'menu:prices') });
    await ctx.answerCallbackQuery();
  });
  bot.callbackQuery('menu:status', async (ctx) => { await saveSession(env.DB, ctx.from.id, 'menu', {}); await showStatus(ctx); await ctx.answerCallbackQuery(); });

  bot.callbackQuery(/^price:(\d+)$/, async (ctx) => {
    const id = Number(ctx.match[1]);
    if (!Number.isSafeInteger(id) || id < 1) { await ctx.answerCallbackQuery('Некоректна ціна'); return; }
    const row = await priceById(env.DB, id);
    if (!row) { await ctx.answerCallbackQuery('Ціну не знайдено'); return; }
    const nonce = crypto.randomUUID().replaceAll('-', '').slice(0, 12);
    await saveSession(env.DB, ctx.from.id, 'price_value', { id, version: row.version, old: row.value_micros }, nonce);
    await ctx.reply(`Нове значення для «${row.label}» (зараз ${row.value_micros / 1_000_000}):`);
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery(/^contact:(phone|email|address|telegram|viber)$/, async (ctx) => {
    const key = ctx.match[1];
    const row = (await contactRows(env.DB)).find((item) => item.key === key);
    if (!row) { await ctx.answerCallbackQuery('Контакт не знайдено'); return; }
    const nonce = crypto.randomUUID().replaceAll('-', '').slice(0, 12);
    await saveSession(env.DB, ctx.from.id, 'contact_value', { key, version: row.version, old: row.value }, nonce);
    await ctx.reply(`Нове значення для «${key}»${key === 'address' ? ' або — для очищення' : ''}:`);
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery(/^lead:([0-9a-f-]{36})$/, async (ctx) => {
    const leadId = ctx.match[1];
    const lead = await env.DB.prepare('SELECT * FROM leads WHERE id=?').bind(leadId).first<LeadRow>();
    if (!lead) { await ctx.answerCallbackQuery('Заявку не знайдено'); return; }
    const keyboard = new InlineKeyboard();
    leadStatuses.forEach((status) => keyboard.text(status, `leadstatus:${status}:${leadId}`).row());
    keyboard.text('Повторити CRM sync', `retry:${leadId}`);
    await ctx.reply(`${leadText(lead)}\n\nОберіть статус або повтор доставки:`, { reply_markup: keyboard });
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery(/^leadstatus:(NEW|CONTACTED|QUALIFIED|CLOSED|SPAM):([0-9a-f-]{36})$/, async (ctx) => {
    const changed = await updateLeadStatus(env.DB, ctx.match[2]!, ctx.match[1]!, String(ctx.from.id));
    await ctx.answerCallbackQuery(changed ? 'Статус оновлено' : 'Заявку не знайдено');
  });

  bot.callbackQuery(/^retry:([0-9a-f-]{36})$/, async (ctx) => {
    const count = await resetLeadDeliveries(env.DB, ctx.match[1]!, ctx.from.id);
    await ctx.answerCallbackQuery(count ? 'Доставку заплановано повторно' : 'Немає безпечних повторів. Неоднозначні доставки потребують перевірки.');
  });

  bot.callbackQuery(/^confirm:(price|contact|padd|prem):([0-9a-f]{12})$/, async (ctx) => {
    const kind = ({ padd: 'price_add', prem: 'price_remove' } as Record<string, string>)[ctx.match[1]!] ?? ctx.match[1]!;
    const session = await getSession(env.DB, ctx.from.id);
    if (session.nonce !== ctx.match[2] || session.state !== `${kind}_confirm`) { await ctx.answerCallbackQuery('Підтвердження застаріло'); return; }
    const data = parseData(session);
    if (kind === 'price_add' || kind === 'price_remove') {
      let reply = 'Дані вже змінилися. Відкрийте список повторно.';
      if (kind === 'price_add') {
        const parsed = priceAddSessionSchema.safeParse(data);
        const { category, key, label, valueMicros } = parsed.success ? parsed.data : {};
        if (category && key && label && valueMicros !== undefined) {
          const result = await addPrice(env.DB, { category, key, label, valueMicros }, ctx.from.id, ctx.match[2]!);
          if (result === 'added') {
            reply = SITE_POSITIONS[category]?.includes(key)
              ? `Позицію «${label}» додано, вона знову показується на сайті.`
              : `Позицію «${label}» збережено. На сайті вона з’явиться, коли розробник додасть її в калькулятор — див. «🛠 Для розробника».`;
          } else if (result === 'exists') reply = `Позиція з ключем ${category}:${key} вже є. Змініть її ціну в списку цін.`;
        }
      } else {
        const parsed = priceRemoveSessionSchema.safeParse(data);
        if (parsed.success) {
          const result = await removePrice(env.DB, parsed.data.id, parsed.data.version, ctx.from.id, ctx.match[2]!);
          if (result === 'removed') reply = `Позицію «${parsed.data.label}» прибрано з сайту й калькулятора.`;
          else if (result === 'last') reply = 'Це остання позиція в розділі — її не можна прибрати.';
        }
      }
      await ctx.editMessageReplyMarkup();
      await ctx.reply(reply, { reply_markup: dashboard() });
      await ctx.answerCallbackQuery();
      return;
    }
    let changed = false;
    if (ctx.match[1] === 'price') {
      const parsed = priceSessionSchema.safeParse(data);
      if (parsed.success && parsed.data.valueMicros !== undefined) changed = await changePrice(env.DB, parsed.data.id, parsed.data.valueMicros, parsed.data.version, ctx.from.id, ctx.match[2]!);
    } else {
      const parsed = contactSessionSchema.safeParse(data);
      if (parsed.success && parsed.data.value !== undefined) changed = await changeContact(env.DB, parsed.data.key, parsed.data.value, parsed.data.version, ctx.from.id, ctx.match[2]!);
    }
    await ctx.editMessageReplyMarkup();
    await ctx.reply(changed ? 'Зміну збережено й записано в аудит.' : 'Дані вже змінилися. Відкрийте список повторно.', { reply_markup: dashboard() });
    await ctx.answerCallbackQuery();
  });

  bot.on('message:text', async (ctx) => {
    const session = await getSession(env.DB, ctx.from.id);
    const data = parseData(session);
    if (session.state === 'price_value') {
      const sessionData = priceSessionSchema.safeParse(data);
      if (!sessionData.success) { await ctx.reply('Ця дія застаріла. Відкрийте ціну повторно.'); return; }
      const current = await priceById(env.DB, sessionData.data.id);
      if (!current) { await ctx.reply('Ціну не знайдено.'); return; }
      const isCoefficient = current && ['construction', 'profile', 'glass'].includes(current.category);
      const valueMicros = parsePriceValue(ctx.message.text, isCoefficient);
      if (valueMicros === null) { await ctx.reply('Введіть десяткове число в допустимих межах (до 6 знаків після коми).'); return; }
      if (!await advanceSession(env.DB, ctx.from.id, 'price_value', 'price_confirm', { ...data, valueMicros }, session.nonce)) {
        await ctx.reply('Ця дія застаріла. Відкрийте ціну повторно.'); return;
      }
      await ctx.reply(`Підтвердити зміну на ${valueMicros / 1_000_000}?`, { reply_markup: new InlineKeyboard().text('Підтвердити', `confirm:price:${session.nonce}`).text('Скасувати', 'menu:prices') });
      return;
    }
    if (session.state === 'price_add_label' || session.state === 'price_add_value') {
      const parsed = priceAddSessionSchema.safeParse(data);
      if (!parsed.success) { await ctx.reply('Ця дія застаріла. Почніть додавання знову.'); return; }
      const { category } = parsed.data;
      if (session.state === 'price_add_label') {
        const label = positionLabelSchema.safeParse(ctx.message.text);
        if (!label.success) { await ctx.reply('Назва має містити від 2 до 60 символів.'); return; }
        // Re-adding a removed position by its name restores the original key (and so its place on the site).
        const removed = (await inactivePrices(env.DB)).find((row) => row.category === category && row.label.toLowerCase() === label.data.toLowerCase());
        const key = removed?.key ?? positionKey(label.data);
        if (!await advanceSession(env.DB, ctx.from.id, 'price_add_label', 'price_add_value', { category, label: label.data, key }, session.nonce)) {
          await ctx.reply('Ця дія застаріла. Почніть додавання знову.'); return;
        }
        await ctx.reply(COEFFICIENT_CATEGORIES.includes(category)
          ? `Коефіцієнт для «${label.data}» (від 0.1 до 10, наприклад 1.15 — на 15% дорожче базової ціни):`
          : `Ціна для «${label.data}» у гривнях (0–100000):`);
        return;
      }
      const valueMicros = parsePriceValue(ctx.message.text, COEFFICIENT_CATEGORIES.includes(category));
      if (valueMicros === null) { await ctx.reply('Введіть десяткове число в допустимих межах (до 6 знаків після коми).'); return; }
      if (!await advanceSession(env.DB, ctx.from.id, 'price_add_value', 'price_add_confirm', { ...parsed.data, valueMicros }, session.nonce)) {
        await ctx.reply('Ця дія застаріла. Почніть додавання знову.'); return;
      }
      await ctx.reply(`Додати «${parsed.data.label}» у розділ «${CATEGORY_LABELS[category]}» зі значенням ${priceText({ category, value_micros: valueMicros })}?`,
        { reply_markup: new InlineKeyboard().text('Додати', `confirm:padd:${session.nonce}`).text('Скасувати', 'menu:prices') });
      return;
    }
    if (session.state === 'contact_value') {
      const parsedKey = contactKeySchema.safeParse(data.key);
      if (!parsedKey.success) { await ctx.reply('Контакт не знайдено.'); return; }
      const key = parsedKey.data;
      const candidate = key === 'address' && ctx.message.text.trim() === '—' ? null : ctx.message.text.trim();
      const parsed = contactValueSchemas[key]?.safeParse(candidate);
      if (!parsed?.success) { await ctx.reply('Некоректне значення контакту.'); return; }
      if (!await advanceSession(env.DB, ctx.from.id, 'contact_value', 'contact_confirm', { ...data, value: parsed.data }, session.nonce)) {
        await ctx.reply('Ця дія застаріла. Відкрийте контакт повторно.'); return;
      }
      await ctx.reply(`Підтвердити «${parsed.data ?? 'порожньо'}»?`, { reply_markup: new InlineKeyboard().text('Підтвердити', `confirm:contact:${session.nonce}`).text('Скасувати', 'menu:contacts') });
      return;
    }
    await ctx.reply('Скористайтеся /start.', { reply_markup: { remove_keyboard: true } });
  });

  bot.on('callback_query:data', (ctx) => ctx.answerCallbackQuery('Ця дія недоступна або застаріла.'));
  return bot;
}

type LeadMessage = Pick<LeadRow, 'public_id' | 'name' | 'phone' | 'city' | 'preferred_contact' | 'contact_handle' | 'comment'
  | 'configuration_json' | 'estimated_product_price_uah' | 'needs_delivery' | 'needs_installation'>;

/** Lead as the manager sees it: contacts, the calculated window with its size, services and the comment. */
export function leadText(lead: LeadMessage): string {
  let window: string[] = [];
  if (lead.configuration_json) {
    // Never lose a notification because of an old or unexpected configuration.
    try { window = configurationLines(JSON.parse(lead.configuration_json) as Configuration); } catch { window = ['Параметри вікна не вдалося прочитати']; }
  }
  const price = lead.estimated_product_price_uah;
  const services = [lead.needs_delivery && 'доставка', lead.needs_installation && 'монтаж'].filter(Boolean);
  return [
    [`Заявка ${lead.public_id}`, lead.name, lead.phone, lead.city, `Зв’язок: ${lead.preferred_contact}${lead.contact_handle ? ` (${lead.contact_handle})` : ''}`],
    window.length || price !== null ? ['📐 Розрахунок', ...window, price === null ? '' : `Орієнтовна вартість: ≈ ${price} грн`] : ['Без розрахунку'],
    services.length ? [`Потрібні послуги: ${services.join(', ')}`] : [],
    lead.comment ? [`Коментар: ${lead.comment}`] : [],
  ].map((block) => block.filter(Boolean).join('\n')).filter(Boolean).join('\n\n').slice(0, 3900);
}

export async function notifyManager(env: Env, lead: LeadMessage): Promise<string> {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_MANAGER_CHAT_ID) throw new Error('telegram_not_configured');
  const bot = new Bot(env.TELEGRAM_BOT_TOKEN, { client: { timeoutSeconds: 15, fetch: (input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init) } });
  const text = `🆕 НОВА ЗАЯВКА\n${leadText(lead)}`;
  const message = await bot.api.sendMessage(env.TELEGRAM_MANAGER_CHAT_ID, text);
  return String(message.message_id);
}
