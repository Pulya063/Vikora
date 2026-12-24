// First line of validation in the website Worker, before anything reaches the API Worker.
// It rejects obviously bad requests cheaply at the edge (wrong method/type/size, foreign origin,
// malformed shape, filled honeypot). The API Worker still validates everything with its full
// schemas, Turnstile and rate limits — this layer never accepts what the API would reject.

const MAX_LEAD_BODY = 32 * 1024; // same limit as the API Worker
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_.:-]{8,80}$/;

export class EdgeRejection extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export function rejection(error: EdgeRejection): Response {
  return Response.json({ detail: error.message }, { status: error.status, headers: { 'Cache-Control': 'no-store' } });
}

const isText = (value: unknown, min: number, max: number) => typeof value === 'string' && value.trim().length >= min && value.length <= max;
const optionalText = (value: unknown, max: number) => value === undefined || value === null || (typeof value === 'string' && value.length <= max);

/** Public GET endpoints take no input: refuse query strings and bodies so they cannot be used for cache busting. */
export function checkPublicGet(request: Request): void {
  if (new URL(request.url).search) throw new EdgeRejection(400, 'Параметри запиту не підтримуються');
}

/** Reads at most MAX_LEAD_BODY bytes: a chunked request has no Content-Length to check up front. */
async function readLimited(request: Request): Promise<ArrayBuffer> {
  const reader = request.body?.getReader();
  if (!reader) return new ArrayBuffer(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_LEAD_BODY) {
      await reader.cancel().catch(() => undefined);
      throw new EdgeRejection(413, 'Запит завеликий');
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  return body.buffer;
}

/** Validates a lead submission and returns the exact body to forward. */
export async function checkLeadRequest(request: Request): Promise<ArrayBuffer> {
  // HTTPS is enforced earlier by worker.ts; compare the Origin with the Host the browser used.
  const origin = request.headers.get('origin');
  const host = request.headers.get('host') ?? new URL(request.url).host;
  let originHost = '';
  try { originHost = origin ? new URL(origin).host : host; } catch { /* rejected below */ }
  if (originHost !== host) throw new EdgeRejection(403, 'Недозволене джерело запиту');
  if (request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') throw new EdgeRejection(415, 'Потрібен application/json');
  if (request.headers.get('content-encoding')) throw new EdgeRejection(415, 'Стиснені запити не підтримуються');
  if (!IDEMPOTENCY_KEY.test(request.headers.get('idempotency-key') ?? '')) throw new EdgeRejection(422, 'Некоректний Idempotency-Key');
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (!Number.isSafeInteger(declared) || declared < 0) throw new EdgeRejection(400, 'Некоректна довжина запиту');
  if (declared > MAX_LEAD_BODY) throw new EdgeRejection(413, 'Запит завеликий');

  const body = await readLimited(request);
  let data: unknown;
  try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)); } catch { throw new EdgeRejection(422, 'Некоректний JSON'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new EdgeRejection(422, 'Перевірте заповнені поля.');
  const lead = data as Record<string, unknown>;
  if (lead.website !== undefined && lead.website !== '') throw new EdgeRejection(422, 'Перевірте заповнені поля.');
  if (lead.consent !== true) throw new EdgeRejection(422, 'Потрібна згода на обробку даних');
  if (!isText(lead.name, 2, 100)) throw new EdgeRejection(422, 'Вкажіть ім’я від 2 до 100 символів');
  if (typeof lead.phone !== 'string' || !/^\+380\d{9}$|^0\d{9}$/.test(lead.phone.replace(/[\s()-]/g, ''))) throw new EdgeRejection(422, 'Вкажіть український номер +380XXXXXXXXX');
  if (!isText(lead.turnstile_token, 1, 2048)) throw new EdgeRejection(422, 'Підтвердьте, що ви не робот');
  if (!optionalText(lead.email, 254) || !optionalText(lead.city, 120) || !optionalText(lead.contact_handle, 100) || !optionalText(lead.comment, 2000)) {
    throw new EdgeRejection(422, 'Перевірте заповнені поля.');
  }
  if (lead.configuration !== undefined && lead.configuration !== null && (typeof lead.configuration !== 'object' || Array.isArray(lead.configuration))) {
    throw new EdgeRejection(422, 'Некоректна конфігурація');
  }
  return body;
}
