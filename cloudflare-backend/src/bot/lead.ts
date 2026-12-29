import { InlineKeyboard, Keyboard, type Context } from 'grammy';
import type { ReplyKeyboardRemove } from 'grammy/types';
import { getSession, saveSession } from '../db/repositories/admin.repository';
import { createLead } from '../db/repositories/leads.repository';
import { listActivePrices } from '../db/repositories/public.repository';
import { dispatchPendingOutbox } from '../jobs/outbox';
import { calculateEstimate, publicPrices } from '../services/prices.service';
import { sendToAdmins } from '../services/notify';
import type { Env } from '../types/env';
import { consumeQuota } from '../middleware/security';
import { configurationSchema, leadSchema, TELEGRAM_KEY_PREFIX, type Configuration } from '../validation';
import { CALC_DONE, CALC_START, LEAD_START } from './calculator';

// Lead requests from ordinary chat messages: any text a visitor writes becomes the comment of a
// lead; the bot then asks for a name and a phone (one-tap contact sharing) and stores the lead
// exactly like the website form does (D1 + outbox → manager chat and Notion).

export const LEAD_NAME = 'lead_name';
export const LEAD_PHONE = 'lead_phone';
export const BUTTONS = { calculator: '🧮 Калькулятор', lead: '📝 Залишити заявку', contacts: '📞 Контакти', cancel: 'Скасувати' } as const;
/** A visitor who sent a lead this recently gets follow-up messages forwarded instead of a new lead. */
const FOLLOW_UP_MINUTES = 30;
/** Per Telegram user and hour: one person must not be able to flood the manager chat and Notion. */
const LEADS_PER_HOUR = 5;
const FOLLOW_UPS_PER_HOUR = 20;

type ReplyKeyboard = Keyboard | ReplyKeyboardRemove;
type LeadDraft = { comment?: string | undefined; configuration?: Configuration | undefined; name?: string | undefined };

function siteUrl(env: Env, path: string): string | null {
  try {
    const base = new URL(env.PUBLIC_SITE_URL ?? '');
    return base.protocol === 'https:' ? new URL(path, base).toString() : null;
  } catch { return null; }
}

/** Persistent reply keyboard for visitors: Mini App calculator, lead request, contacts. */
export function mainKeyboard(env: Env): Keyboard {
  const keyboard = new Keyboard();
  const miniApp = siteUrl(env, '/tg/calculator');
  if (miniApp) keyboard.webApp(BUTTONS.calculator, miniApp).row();
  return keyboard.text(BUTTONS.lead).text(BUTTONS.contacts).resized().persistent();
}

function draftOf(dataJson: string): LeadDraft {
  try {
    const data = JSON.parse(dataJson) as Record<string, unknown>;
    const configuration = configurationSchema.safeParse(data.configuration);
    return {
      comment: typeof data.comment === 'string' ? data.comment : undefined,
      name: typeof data.name === 'string' ? data.name : undefined,
      configuration: configuration.success ? configuration.data : undefined,
    };
  } catch { return {}; }
}

function contactHandle(ctx: Context): string {
  return ctx.from?.username ? `@${ctx.from.username}` : `tg id ${ctx.from!.id}`;
}

// Only leads created by the bot itself: a website lead can claim any Telegram handle.
async function recentLead(env: Env, handle: string): Promise<string | null> {
  const row = await env.DB.prepare(
    `SELECT public_id FROM leads WHERE contact_handle=? AND idempotency_key LIKE '${TELEGRAM_KEY_PREFIX}%'
     AND created_at > strftime('%Y-%m-%dT%H:%M:%fZ','now','-${FOLLOW_UP_MINUTES} minutes') ORDER BY created_at DESC LIMIT 1`,
  ).bind(handle).first<{ public_id: string }>();
  return row?.public_id ?? null;
}

async function forwardFollowUp(env: Env, publicId: string, handle: string, text: string): Promise<boolean> {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_MANAGER_CHAT_ID) return false;
  await sendToAdmins(env, `Доповнення до заявки ${publicId} від ${handle}:\n${text}`);
  return true;
}

async function askName(env: Env, ctx: Context, draft: LeadDraft, intro: string): Promise<void> {
  await saveSession(env.DB, ctx.from!.id, LEAD_NAME, draft);
  const keyboard = new Keyboard();
  const firstName = ctx.from?.first_name?.trim();
  if (firstName && firstName.length >= 2 && firstName.length <= 100) keyboard.text(firstName).row();
  await ctx.reply(`${intro}\n\nЯк до вас звертатися?`, { reply_markup: keyboard.text(BUTTONS.cancel).resized().oneTime() });
}

async function askPhone(env: Env, ctx: Context, draft: LeadDraft, intro: string): Promise<void> {
  await saveSession(env.DB, ctx.from!.id, LEAD_PHONE, draft);
  const keyboard = new Keyboard().requestContact('📱 Надіслати номер').row().text(BUTTONS.cancel).resized().oneTime();
  await ctx.reply(`${intro} Надішліть номер телефону кнопкою нижче або напишіть його у форматі +380XXXXXXXXX.`, { reply_markup: keyboard });
}

/** After the Mini App sent a calculation: the visitor already asked for a lead, so only the phone is missing. */
export async function startLeadWithCalculation(env: Env, ctx: Context, configuration: Configuration): Promise<void> {
  const name = ctx.from?.first_name?.replace(/\s+/g, ' ').trim() ?? '';
  if (name.length < 2 || name.length > 100) { await askName(env, ctx, { configuration }, 'Оформимо заявку з вашим розрахунком.'); return; }
  await askPhone(env, ctx, { configuration, name }, `${name}, залишився один крок, щоб передати заявку з цим розрахунком менеджеру.`);
}

async function cancel(env: Env, ctx: Context, draft: LeadDraft, keyboard: ReplyKeyboard): Promise<void> {
  // The estimate stays in the chat with its button, so it must still be attachable afterwards.
  const { configuration } = draft;
  await saveSession(env.DB, ctx.from!.id, configuration ? CALC_DONE : 'menu', configuration ? { configuration } : {});
  await ctx.reply('Заявку скасовано. Напишіть повідомлення будь-коли — ми його отримаємо.', { reply_markup: keyboard });
}

async function submit(env: Env, ctx: Context, draft: LeadDraft, phone: string, keyboard: ReplyKeyboard): Promise<void> {
  const handle = contactHandle(ctx);
  const configuration = draft.configuration ?? null;
  let pricingVersion: string | null = null;
  const priceRows = await listActivePrices(env.DB);
  if (configuration) {
    try { pricingVersion = calculateEstimate(configuration, await publicPrices(priceRows)).pricing_version; } catch { /* lead keeps the comment only */ }
  }
  const parsed = leadSchema.safeParse({
    name: draft.name, phone, city: '', preferred_contact: 'Telegram', contact_handle: handle,
    comment: [draft.comment, 'Заявка з Telegram-бота'].filter(Boolean).join('\n\n'),
    configuration: pricingVersion ? configuration : null, pricing_version: pricingVersion,
    needs_delivery: configuration?.services_requested.delivery ?? false,
    needs_installation: configuration?.services_requested.installation ?? false,
    // The visitor sent the data to the bot to be contacted; Turnstile does not apply to Telegram.
    consent: true, turnstile_token: 'telegram-bot',
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    await ctx.reply(issue?.path[0] === 'phone' ? 'Вкажіть український номер у форматі +380XXXXXXXXX або натисніть «Надіслати номер».' : `${issue?.message ?? 'Перевірте дані'}. Спробуйте ще раз.`);
    return;
  }
  if (!await consumeQuota(env.DB, `bot-lead:${ctx.from!.id}`, LEADS_PER_HOUR, 3600)) {
    await saveSession(env.DB, ctx.from!.id, 'menu', {});
    await ctx.reply('Ви вже надіслали кілька заявок. Менеджер зв’яжеться з вами; нову заявку можна залишити за годину.', { reply_markup: keyboard });
    return;
  }
  // The Telegram update id makes webhook retries idempotent.
  const { lead, created } = await createLead(env.DB, parsed.data, `${TELEGRAM_KEY_PREFIX}${ctx.update.update_id}`, priceRows);
  await saveSession(env.DB, ctx.from!.id, 'menu', {});
  if (created) await dispatchPendingOutbox(env, 5).catch(() => 0);
  await ctx.reply([
    `Дякуємо, ${lead.name}! Заявку ${lead.public_id} прийнято.`,
    lead.estimated_product_price_uah === null ? '' : `Орієнтовна вартість: ≈ ${lead.estimated_product_price_uah.toLocaleString('uk-UA')} грн.`,
    'Менеджер зв’яжеться з вами найближчим часом. Якщо хочете щось додати — просто напишіть сюди.',
  ].filter(Boolean).join('\n'), { reply_markup: keyboard });
}

/**
 * Lead flow for every private-chat user. Free text starts a lead only when allowFreeText is set
 * (visitors, not admins). Returns false when the update is not for this flow.
 */
export async function handleLead(env: Env, ctx: Context, options: { allowFreeText: boolean }): Promise<boolean> {
  const userId = ctx.from?.id;
  if (!userId) return false;
  const data = ctx.callbackQuery?.data;
  const text = ctx.message?.text?.trim();
  // Admins have no calculator, so the visitor keyboard must not come back for them.
  const keyboardAfter: ReplyKeyboard = options.allowFreeText ? mainKeyboard(env) : { remove_keyboard: true };

  if (data === LEAD_START || text === BUTTONS.lead || text?.split(/[\s@]/, 1)[0]?.toLowerCase() === '/order') {
    const session = await getSession(env.DB, userId);
    // The button may be pressed while the bot already waits for a name or phone: keep the calculation.
    const draft: LeadDraft = [CALC_DONE, LEAD_NAME, LEAD_PHONE].includes(session.state) ? { configuration: draftOf(session.data_json).configuration } : {};
    if (ctx.callbackQuery) await ctx.answerCallbackQuery();
    await askName(env, ctx, draft, draft.configuration ? 'Оформимо заявку з вашим розрахунком.' : 'Залишимо заявку для менеджера.');
    return true;
  }
  if (options.allowFreeText && text === BUTTONS.calculator) {
    // The reply-keyboard button opens the Mini App; plain text means the client cannot open it.
    await ctx.reply('Розрахуємо тут, у чаті:', { reply_markup: new InlineKeyboard().text('Розрахувати вікно', CALC_START) });
    return true;
  }

  const contact = ctx.message?.contact;
  if (text === undefined && !contact) return false;
  const session = await getSession(env.DB, userId);
  const inFlow = session.state === LEAD_NAME || session.state === LEAD_PHONE;
  if (inFlow && (text === BUTTONS.cancel || text?.toLowerCase() === '/cancel')) { await cancel(env, ctx, draftOf(session.data_json), keyboardAfter); return true; }

  if (session.state === LEAD_NAME && text !== undefined && !text.startsWith('/')) {
    const name = text.replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > 100) { await ctx.reply('Вкажіть ім’я від 2 до 100 символів.'); return true; }
    await askPhone(env, ctx, { ...draftOf(session.data_json), name }, `Дякуємо, ${name}!`);
    return true;
  }
  if (session.state === LEAD_PHONE) {
    if (contact) {
      // Only the visitor's own contact: a forwarded card of someone else is not consent.
      if (contact.user_id !== userId) { await ctx.reply('Надішліть, будь ласка, власний номер кнопкою «Надіслати номер».'); return true; }
      await submit(env, ctx, draftOf(session.data_json), contact.phone_number.startsWith('+') ? contact.phone_number : `+${contact.phone_number}`, keyboardAfter);
      return true;
    }
    if (text !== undefined && !text.startsWith('/')) { await submit(env, ctx, draftOf(session.data_json), text, keyboardAfter); return true; }
  }

  if (!options.allowFreeText || text === undefined || text.startsWith('/') || !text || inFlow || text === BUTTONS.contacts) return false;
  if (session.state !== 'menu' && session.state !== CALC_DONE) return false;
  const handle = contactHandle(ctx);
  const previous = await recentLead(env, handle);
  if (previous) {
    const allowed = await consumeQuota(env.DB, `bot-follow-up:${userId}`, FOLLOW_UPS_PER_HOUR, 3600);
    const forwarded = allowed && await forwardFollowUp(env, previous, handle, text).catch(() => false);
    await ctx.reply(forwarded ? `Передали ваше повідомлення менеджеру (заявка ${previous}).` : `Ваша заявка ${previous} вже в роботі — менеджер зв’яжеться з вами.`, { reply_markup: mainKeyboard(env) });
    return true;
  }
  const draft: LeadDraft = { comment: text.slice(0, 1500) };
  if (session.state === CALC_DONE) draft.configuration = draftOf(session.data_json).configuration;
  await askName(env, ctx, draft, 'Дякуємо за повідомлення! Передамо його менеджеру як заявку.');
  return true;
}
