import { InlineKeyboard, type Context } from 'grammy';
import products from '../../../shared/catalog/products.json';
import { hasPrice, PricingInputError, type PublicPrices } from '../../../shared/pricing';
import { cachedJson, publicCacheKeys } from '../cache/public-cache';
import { getSession, saveSession } from '../db/repositories/admin.repository';
import { listActivePrices } from '../db/repositories/public.repository';
import { calculateEstimate, publicPrices } from '../services/prices.service';
import type { Env } from '../types/env';
import { configurationSchema, type Configuration } from '../validation';

// Window estimate inside the bot, available to every private-chat user (admins included).
// Construction / profile / glass are chosen with stateless buttons (state lives in callback
// data); only the size step stores a short-lived bot_sessions row to read the text reply.

const CONSTRUCTIONS = { fixed: ['Глухе', 1], single: ['Одностулкове', 1], double: ['Двостулкове', 2], triple: ['Тристулкове', 3] } as const;
type ConstructionKey = keyof typeof CONSTRUCTIONS;
const GLASS_LABELS: Record<string, string> = { standard: 'Стандартний', energy_saving: 'Енергозберігаючий', solar_control: 'Сонцезахисний' };
export const CALC_STATE = 'calc_size';
export const CALC_START = 'calc:start';
/** Session state holding the last estimate, so 'Залишити заявку' can attach it. */
export const CALC_DONE = 'calc_done';
export const LEAD_START = 'req:start';

const isConstruction = (value: string): value is ConstructionKey => value in CONSTRUCTIONS;

function siteUrl(env: Env, path: string): string | null {
  try {
    const base = new URL(env.PUBLIC_SITE_URL ?? '');
    return base.protocol === 'https:' ? new URL(path, base).toString() : null;
  } catch { return null; }
}

function openings(construction: ConstructionKey): Array<'fixed' | 'tilt_turn'> {
  const sections = CONSTRUCTIONS[construction][1];
  // Same default as the website calculator: the last sash tilts and turns, the rest are fixed.
  return Array.from({ length: sections }, (_, index) => construction === 'fixed' || index < sections - 1 ? 'fixed' : 'tilt_turn');
}

const loadPrices = (env: Env) => cachedJson(publicCacheKeys.prices, async () => publicPrices(await listActivePrices(env.DB)));

/** Prices for filtering the buttons; without them every option is shown and pricing reports the problem later. */
async function optionalPrices(env: Env): Promise<PublicPrices | null> {
  try { return await loadPrices(env); } catch { return null; }
}

// Positions the admin removed in the bot are not offered.
const offered = (prices: PublicPrices | null, category: string, key: string) => !prices || hasPrice(prices, category, key);

async function chooseConstruction(env: Env, ctx: Context): Promise<void> {
  const prices = await optionalPrices(env);
  const keyboard = new InlineKeyboard();
  Object.entries(CONSTRUCTIONS).filter(([key]) => offered(prices, 'construction', key)
    && openings(key as ConstructionKey).every((opening) => offered(prices, 'opening', opening)))
    .forEach(([key, [label]], index) => { keyboard.text(label, `calc:c:${key}`); if (index % 2 === 1) keyboard.row(); });
  await ctx.reply('Розрахунок вікна\n\nКрок 1/4. Оберіть конструкцію:', { reply_markup: keyboard });
}

/**
 * Handles calculator callbacks and the size reply. Returns false when the update is not for the calculator.
 * onMiniAppResult runs after a calculation sent from the Mini App was priced and shown in the chat.
 */
export async function handleCalculator(env: Env, ctx: Context, onMiniAppResult: (configuration: Configuration) => Promise<void>): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  const userId = ctx.from?.id;
  if (!userId) return false;

  if (data === CALC_START || ctx.message?.text?.trim().split(/[\s@]/, 1)[0]?.toLowerCase() === '/calc') {
    await chooseConstruction(env, ctx);
    if (ctx.callbackQuery) await ctx.answerCallbackQuery();
    return true;
  }

  if (data?.startsWith('calc:')) {
    const [, step, construction = '', profileIndex = '', glass = ''] = data.split(':');
    const product = products[Number(profileIndex)];
    if (!isConstruction(construction)) { await ctx.answerCallbackQuery('Розрахунок застарів. Почніть знову.'); return true; }
    const prices = step === 'c' || step === 'p' ? await optionalPrices(env) : null;
    if (step === 'c') {
      const keyboard = new InlineKeyboard();
      products.forEach((item, index) => { if (offered(prices, 'profile', item.id)) keyboard.text(item.name, `calc:p:${construction}:${index}`).row(); });
      await ctx.reply('Крок 2/4. Оберіть профільну систему:', { reply_markup: keyboard });
    } else if (step === 'p' && product) {
      const keyboard = new InlineKeyboard();
      product.glassOptions.filter((option) => offered(prices, 'glass', option)).forEach((option) => keyboard.text(GLASS_LABELS[option] ?? option, `calc:g:${construction}:${profileIndex}:${option}`).row());
      await ctx.reply('Крок 3/4. Оберіть склопакет:', { reply_markup: keyboard });
    } else if (step === 'g' && product && product.glassOptions.includes(glass)) {
      await saveSession(env.DB, userId, CALC_STATE, { construction, profile: product.id, glass });
      await ctx.reply('Крок 4/4. Надішліть розміри вікна в міліметрах: ширина×висота, наприклад 1400x1200.\nШирина 400–3000 мм, висота 400–2400 мм.');
    } else {
      await ctx.answerCallbackQuery('Розрахунок застарів. Почніть знову.');
      return true;
    }
    await ctx.answerCallbackQuery();
    return true;
  }

  // Result of the Mini App calculator (Telegram.WebApp.sendData from the reply-keyboard button).
  const webAppData = (ctx.message as { web_app_data?: { data?: unknown } } | undefined)?.web_app_data?.data;
  if (typeof webAppData === 'string') {
    let payload: unknown = null;
    try { payload = (JSON.parse(webAppData) as { configuration?: unknown }).configuration; } catch { /* rejected below */ }
    const parsed = configurationSchema.safeParse(payload);
    if (!parsed.success) { await ctx.reply(`${parsed.error.issues[0]?.message ?? 'Некоректні параметри'}. Змініть параметри в калькуляторі.`); return true; }
    if (await replyWithEstimate(env, ctx, userId, parsed.data)) await onMiniAppResult(parsed.data);
    return true;
  }

  const text = ctx.message?.text;
  if (text === undefined || text.startsWith('/')) return false;
  const session = await getSession(env.DB, userId);
  if (session.state !== CALC_STATE) return false;
  let saved: { construction?: string; profile?: string; glass?: string };
  try { saved = JSON.parse(session.data_json) as typeof saved; } catch { saved = {}; }
  if (!saved.construction || !isConstruction(saved.construction)) { await chooseConstruction(env, ctx); return true; }

  const size = /^\s*(\d{3,4})\s*[xх×*\s]\s*(\d{3,4})\s*(мм|mm)?\s*$/iu.exec(text);
  if (!size) { await ctx.reply('Вкажіть розміри у форматі ширина×висота, наприклад 1400x1200.'); return true; }
  const sections = CONSTRUCTIONS[saved.construction][1];
  const parsed = configurationSchema.safeParse({
    profile: saved.profile, construction: saved.construction, sections, opening: openings(saved.construction),
    glass_unit: saved.glass, dimensions: { width_mm: Number(size[1]), height_mm: Number(size[2]) },
  });
  if (!parsed.success) { await ctx.reply(`${parsed.error.issues[0]?.message ?? 'Некоректні розміри'}. Спробуйте інші розміри.`); return true; }
  await replyWithEstimate(env, ctx, userId, parsed.data);
  return true;
}

const OPENING_LABELS: Record<string, string> = { fixed: 'глуха', turn: 'поворотна', tilt_turn: 'поворотно-відкидна' };
const EXTRA_LABELS: Record<string, string> = {
  warm_edge: 'тепла дистанційна рамка', child_lock: 'дитячий замок', upgraded_hardware: 'протизламна фурнітура',
  hidden_hardware: 'повністю прихована фурнітура activPilot Select', mosquito_net: 'москітна сітка',
  window_sill: 'підвіконня', exterior_sill: 'відлив',
};

/** Human-readable window parameters: the visitor's estimate and the manager's lead message share it. */
export function configurationLines(config: Configuration): string[] {
  const product = products.find((item) => item.id === config.profile);
  return [
    `${CONSTRUCTIONS[config.construction][0]}, ${config.dimensions.width_mm}×${config.dimensions.height_mm} мм`,
    config.sections > 1 ? `Відкривання: ${config.opening.map((item) => OPENING_LABELS[item] ?? item).join(' / ')}` : '',
    `Профіль: ${product?.name ?? config.profile}`,
    `Склопакет: ${GLASS_LABELS[config.glass_unit] ?? config.glass_unit}`,
    config.extras.length ? `Опції: ${config.extras.map((item) => EXTRA_LABELS[item] ?? item).join(', ')}` : '',
  ].filter(Boolean);
}

/** Prices a validated configuration, remembers it for a lead and replies with the estimate. Returns false when it cannot be priced. */
async function replyWithEstimate(env: Env, ctx: Context, userId: number, config: Configuration): Promise<boolean> {
  let estimate: ReturnType<typeof calculateEstimate>;
  try {
    estimate = calculateEstimate(config, await loadPrices(env));
  } catch (error) {
    await saveSession(env.DB, userId, 'menu', {});
    await ctx.reply(error instanceof PricingInputError ? `${error.message}. Залиште заявку — менеджер підбере варіант.` : 'Ціни тимчасово недоступні. Спробуйте пізніше.',
      { reply_markup: new InlineKeyboard().text('Залишити заявку', LEAD_START) });
    return false;
  }
  await saveSession(env.DB, userId, CALC_DONE, { configuration: config });
  const services = [config.services_requested.delivery && 'доставка', config.services_requested.installation && 'монтаж'].filter(Boolean);
  const keyboard = new InlineKeyboard().text('Залишити заявку з цим розрахунком', LEAD_START).row();
  const order = siteUrl(env, `/calculator?profile=${config.profile}&w=${config.dimensions.width_mm}&h=${config.dimensions.height_mm}&s=${config.sections}`);
  if (order) keyboard.url('Відкрити на сайті', order).row();
  keyboard.text('Новий розрахунок', CALC_START);
  await ctx.reply([
    'Орієнтовна вартість вікна',
    '',
    ...configurationLines(config),
    services.length ? `Послуги: ${services.join(', ')} (розраховуються окремо)` : '',
    '',
    `≈ ${estimate.estimated_product_price_uah.toLocaleString('uk-UA')} грн`,
    estimate.breakdown.minimum_applied ? 'Застосовано мінімальну вартість замовлення.' : '',
    'Без доставки та монтажу. Точну ціну підтвердить менеджер після заміру.',
  ].filter((line, index, lines) => line !== '' || lines[index - 1] !== '').join('\n'), { reply_markup: keyboard });
  return true;
}
