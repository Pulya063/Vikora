// Custom Worker entry wrapping the OpenNext worker (see wrangler.jsonc "main").
// Prerendered pages come back with `s-maxage` only, which browsers ignore, so every visit
// re-downloaded the full HTML. Make them browser-cacheable with revalidation: the browser
// keeps the page and gets a body-less 304 while the deployment is unchanged. max-age=0
// (not longer) because a new deployment removes the old hashed chunks the old HTML references.
// Excluded from tsconfig: .open-next/worker.js exists only after `opennextjs-cloudflare build`.
// @ts-expect-error generated module
import openNext from './.open-next/worker.js';

type Handler = { fetch(request: Request, env: unknown, ctx: unknown): Promise<Response> };

const HTML_CACHE_CONTROL = 'public, max-age=0, must-revalidate';
const CANONICAL_HOST = 'www.vikora.vn.ua';
const bareTag = (tag: string) => tag.trim().replace(/^W\//, '');

export default {
  async fetch(request: Request, env: unknown, ctx: unknown): Promise<Response> {
    const url = new URL(request.url);
    // One hop to the canonical origin: http -> https and apex -> www (local development stays on http).
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.hostname === 'vikora.vn.ua' || (url.protocol === 'http:' && !local)) {
      if (url.hostname === 'vikora.vn.ua') url.hostname = CANONICAL_HOST;
      url.protocol = 'https:';
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return Response.json({ detail: 'Для надсилання даних потрібне HTTPS-з’єднання' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
      }
      return Response.redirect(url.toString(), 301);
    }
    const response = await (openNext as Handler).fetch(request, env, ctx);
    const prerendered = (request.method === 'GET' || request.method === 'HEAD') && response.status === 200
      && (response.headers.get('content-type') ?? '').startsWith('text/html')
      && (response.headers.get('cache-control') ?? '').includes('s-maxage=');
    if (!prerendered) return response;

    const headers = new Headers(response.headers);
    headers.set('Cache-Control', HTML_CACHE_CONTROL);
    const etag = headers.get('etag');
    const conditional = request.headers.get('if-none-match');
    if (etag && conditional && conditional.split(',').some((tag) => tag.trim() === '*' || bareTag(tag) === bareTag(etag))) {
      await response.body?.cancel();
      headers.delete('content-length');
      return new Response(null, { status: 304, headers });
    }
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  },
};
