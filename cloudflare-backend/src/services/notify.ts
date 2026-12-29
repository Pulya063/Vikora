import { Bot } from 'grammy';
import type { Env } from '../types/env';

/** The configured manager chat plus every active bot admin, without duplicates. */
async function recipients(env: Env, managerChat: string): Promise<string[]> {
  try {
    const rows = await env.DB.prepare('SELECT telegram_user_id FROM bot_admins WHERE active=1').all<{ telegram_user_id: number }>();
    return [...new Set([managerChat, ...rows.results.map((row) => String(row.telegram_user_id))])];
  } catch { return [managerChat]; } // A storage hiccup must not cost the manager the message.
}

/**
 * Sends a text to every admin and returns the first delivered message id. One admin who blocked the
 * bot or never started it must not hide the lead from the others, and a retry would duplicate it for
 * those who already have it, so the call fails only when nobody received the message.
 */
export async function sendToAdmins(env: Env, text: string): Promise<string> {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_MANAGER_CHAT_ID) throw new Error('telegram_not_configured');
  const bot = new Bot(env.TELEGRAM_BOT_TOKEN, { client: { timeoutSeconds: 15, fetch: (input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init) } });
  const results = await Promise.allSettled((await recipients(env, env.TELEGRAM_MANAGER_CHAT_ID)).map((chat) => bot.api.sendMessage(chat, text.slice(0, 4000))));
  const failures = results.filter((result) => result.status === 'rejected').map((result) => result.reason as unknown);
  const delivered = results.find((result) => result.status === 'fulfilled');
  if (delivered) {
    if (failures.length) console.warn('admin_notification_partial', { delivered: results.length - failures.length, failed: failures.length });
    return String(delivered.value.message_id);
  }
  // Without a Telegram error code the send may have gone through: report that one, so it is never repeated blindly.
  throw failures.find((error) => !(error && typeof error === 'object' && 'error_code' in error)) ?? failures[0];
}
