// Large header photos that also have a `-800.webp` version for phones in public/images.
const responsive: Record<string, number> = {
  '/images/products/comfort-hero-hq.webp': 1448,
  '/images/products/comfort-pro-hero-hq.webp': 1448,
  '/images/products/grand-pro-hero-hq.webp': 1448,
  '/images/catalog/pvc-door-hero-premium.webp': 1448,
  '/images/technologies-hero.webp': 1200,
  '/images/about-consultation.webp': 1280,
  '/images/accessories/insulated-glass-unit.webp': 1280,
};

export function heroImage(src: string) {
  const width = responsive[src];
  return width
    ? {src, srcSet: `${src.replace(/\.webp$/, '-800.webp')} 800w, ${src} ${width}w`, sizes: '(max-width:767px) 100vw, 60vw'}
    : {src};
}
