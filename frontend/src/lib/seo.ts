import type {Metadata} from 'next';
import {initialContacts} from './publicApi';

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

const region = {'@type': 'AdministrativeArea', name: 'Вінницька область'};
export const serviceArea = [
  ...['Гайсин', 'Ладижин', 'Бершадь', 'Тростянець', 'Теплик', 'Чечельник'].map(name => ({'@type': 'City', name, containedInPlace: region})),
  {'@type': 'AdministrativeArea', name: 'Гайсинський район', containedInPlace: region},
];
export const businessId = `${siteUrl}/#business`;

/** The business works by visits and has no public address, so only the service area is declared. */
export function localBusinessJsonLd() {
  const {phone, email} = initialContacts.contacts;
  return {
    '@context': 'https://schema.org', '@type': 'HomeAndConstructionBusiness', '@id': businessId,
    name: 'VIKORA', url: siteUrl, telephone: phone, email, image: siteUrl + ogImage.url, areaServed: serviceArea,
    description: 'Металопластикові вікна та вхідні двері у Гайсині та Гайсинському районі. Підбір, замір, доставка та монтаж.',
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
