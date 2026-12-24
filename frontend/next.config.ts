import type { NextConfig } from 'next';
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants';
// Pages are prerendered, so inline Next.js scripts cannot carry a nonce ('unsafe-inline' stays);
// the allow-lists still block foreign scripts, frames and data exfiltration to other hosts.
const csp = (frameAncestors: string, scripts = '') => {
  const dev = process.env.NODE_ENV !== 'production';
  let api = '';
  try { api = ` ${new URL(process.env.NEXT_PUBLIC_API_BASE_URL || '').origin}`; } catch { /* same-origin API */ }
  return [
    `script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com https://static.cloudflareinsights.com${scripts}${dev ? " 'unsafe-eval'" : ''}`,
    "frame-src https://challenges.cloudflare.com",
    `connect-src 'self' https://challenges.cloudflare.com https://cloudflareinsights.com${api}${dev ? ' ws:' : ''}`,
    "object-src 'none'", "base-uri 'self'", "form-action 'self'", `frame-ancestors ${frameAncestors}`,
  ].join('; ');
};
const config: NextConfig = {
  poweredByHeader: false,
  async rewrites() {
    const legacy = process.env.NEXT_PUBLIC_BACKEND_MODE === 'legacy';
    // Cloudflare mode: /api/prices|contacts|leads are route handlers (src/app/api/*) using the BACKEND service binding.
    if (!legacy) return [];
    const api = (process.env.API_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');
    // Only the website's public contract. Never proxy Telegram/internal APIs.
    const paths = ['v1/contact-information','v1/calculator/estimate','v1/quote-requests'];
    return paths.map(path => ({source: `/api/${path}`, destination: `${api}/api/${path}`}));
  },
  async headers() { return [{ source: '/:path*', headers: [
    {key:'X-Content-Type-Options',value:'nosniff'},
    {key:'Referrer-Policy',value:'strict-origin-when-cross-origin'},
    {key:'X-Frame-Options',value:'DENY'},
    {key:'Strict-Transport-Security',value:'max-age=31536000'},
    {key:'Content-Security-Policy',value:csp("'none'")},
    {key:'Permissions-Policy',value:'camera=(), microphone=(), geolocation=()'}
  ]},
  // The Telegram Mini App page is framed by Telegram Web; CSP frame-ancestors supersedes X-Frame-Options.
  { source: '/tg/:path*', headers: [
    {key:'Content-Security-Policy',value:csp("'self' https://web.telegram.org https://*.telegram.org", ' https://telegram.org')}
  ]}]; }
};
export default (phase: string): NextConfig => ({
  ...config,
  // Keep live development assets separate from production builds.
  distDir: phase === PHASE_DEVELOPMENT_SERVER ? (process.env.NEXT_DEV_DIST_DIR || '.next-dev') : '.next',
});
