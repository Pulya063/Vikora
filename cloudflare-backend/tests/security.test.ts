import { describe, expect, it } from 'vitest';
import { timingSafeEqual } from '../src/middleware/security';
import { app } from '../src/index';
import type { Env } from '../src/types/env';

describe('security helpers', () => {
  it('compares webhook secrets without accepting prefixes or empty values', () => {
    expect(timingSafeEqual('secret-value', 'secret-value')).toBe(true);
    expect(timingSafeEqual('secret-value', 'secret')).toBe(false);
    expect(timingSafeEqual('', 'secret-value')).toBe(false);
  });
});

describe('HTTPS enforcement', () => {
  it('redirects plain-HTTP reads and refuses plain-HTTP writes on deployed environments', async () => {
    const env = { APP_ENV: 'production' } as unknown as Env;
    const read = await app.request('http://api.vikora.vn.ua/health', {}, env);
    expect(read.status).toBe(301);
    expect(read.headers.get('location')).toBe('https://api.vikora.vn.ua/health');
    const write = await app.request('http://api.vikora.vn.ua/api/leads', { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } }, env);
    expect(write.status).toBe(400);
  });
});
