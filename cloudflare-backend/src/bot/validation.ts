import { z } from 'zod';

const text = z.string().trim().refine((value) => !/[\u0000-\u001f\u007f]/u.test(value));
export const contactKeySchema = z.enum(['phone', 'email', 'address', 'telegram', 'viber']);
export type ContactKey = z.infer<typeof contactKeySchema>;

function contactUrl(protocol: 'tg:' | 'viber:') {
  return text.pipe(z.url().max(500)).refine((value) => {
    const url = new URL(value);
    return !url.username && !url.password && (url.protocol === 'https:' || url.protocol === protocol);
  });
}

export const contactValueSchemas: Record<ContactKey, z.ZodType<string | null>> = {
  phone: text.refine((value) => /^\+?[0-9 ()-]+$/.test(value) && /^[0-9]{10,15}$/.test(value.replace(/\D/g, ''))),
  email: text.pipe(z.email().max(254)),
  address: text.pipe(z.string().min(3).max(300)).nullable(),
  telegram: contactUrl('tg:'),
  viber: contactUrl('viber:'),
};

const version = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
export const priceSessionSchema = z.object({ id: version, version, old: z.number().int().nonnegative(), valueMicros: z.number().int().nonnegative().optional() });
export const contactSessionSchema = z.object({ key: contactKeySchema, version, old: z.string().nullable(), value: z.string().nullable().optional() });

/** Accept ordinary decimal input only; reject exponent, hex, whitespace and rounding ambiguity. */
export function parsePriceValue(input: string, coefficient: boolean): number | null {
  const normalized = input.trim().replace(',', '.');
  if (!/^\d{1,6}(?:\.\d{1,6})?$/.test(normalized)) return null;
  const value = Number(normalized);
  if (coefficient ? value < 0.1 || value > 10 : value < 0 || value > 100_000) return null;
  return Math.round(value * 1_000_000);
}

const editableCategory = z.enum(['construction', 'profile', 'glass', 'opening', 'accessory']);
export const priceAddSessionSchema = z.object({
  category: editableCategory,
  label: z.string().min(2).max(60).optional(),
  key: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/).optional(),
  valueMicros: z.number().int().nonnegative().optional(),
});
export const priceRemoveSessionSchema = z.object({ id: version, version, label: z.string() });

/** Position name typed by the admin: 2–60 printable characters. */
export const positionLabelSchema = text.pipe(z.string().min(2).max(60));

const UA_LATIN: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'h', ґ: 'g', д: 'd', е: 'e', є: 'ie', ж: 'zh', з: 'z', и: 'y', і: 'i', ї: 'i', й: 'i', к: 'k', л: 'l',
  м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ь: '', ю: 'iu', я: 'ia',
};

/** Stable latin key for a new position, derived from its Ukrainian name (e.g. «Ламінація» → laminatsiia). */
export function positionKey(label: string): string {
  const key = [...label.toLowerCase()].map((char) => UA_LATIN[char] ?? char).join('')
    .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40).replace(/_+$/, '');
  return key || `item_${crypto.randomUUID().slice(0, 8)}`;
}
