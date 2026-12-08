// Brand assets. Defaults point at the existing nexusluma.com assets so the marketplace
// matches the main site; for best performance copy them into /public and set the env vars
// (e.g. VITE_BRAND_LOGO_URL=/brand/logo.webp). Every consumer has a CSS/SVG fallback.
export const BRAND = {
  logoUrl: import.meta.env.VITE_BRAND_LOGO_URL || 'https://www.nexusluma.com/Asset/nexus-luma-logo-176.webp',
  heroImageUrl: import.meta.env.VITE_HERO_IMAGE_URL || 'https://www.nexusluma.com/Asset/astro%20man%20in%20space.webp',
};
