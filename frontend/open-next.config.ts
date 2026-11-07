import { defineCloudflareConfig } from '@opennextjs/cloudflare';
import staticAssetsIncrementalCache from '@opennextjs/cloudflare/overrides/incremental-cache/static-assets-incremental-cache';

// All pages are prerendered at build time (no ISR/revalidation): serve them straight from
// Workers static assets instead of rendering on every request. Live data (contacts, prices)
// is fetched client-side from the cached /api/* routes.
export default defineCloudflareConfig({
  incrementalCache: staticAssetsIncrementalCache,
  enableCacheInterception: true,
});
