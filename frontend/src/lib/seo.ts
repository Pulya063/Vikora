import type {Metadata} from 'next';

export const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000').replace(/\/$/, '');
export const ogImage = {url: '/images/og-vikora.jpg', width: 1200, height: 630, alt: 'VIKORA — вікна та вхідні двері'};

/** Per-page title, description, canonical and social preview. Next.js replaces (not merges) nested openGraph, so it is complete here. */
export function pageMetadata({title, description, path}: {title: string; description: string; path: string}): Metadata {
  return {
    title, description,
    alternates: {canonical: path},
    openGraph: {title: `${title} | VIKORA`, description, url: path, siteName: 'VIKORA', locale: 'uk_UA', type: 'website', images: [ogImage]},
  };
}

export function breadcrumbJsonLd(items: {label: string; href?: string}[]) {
  return {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem', position: index + 1, name: item.label, ...(item.href && {item: `${siteUrl}${item.href}`}),
    })),
  };
}
