import type { MarketplaceCard } from './types';

/**
 * Placeholder listings shown on the marketplace only while no real product is published,
 * so visitors see what the catalogue will look like. They are marked as samples, cannot be
 * promoted and have no detail page. Remove this file once real products are live.
 */
const S: [name: string, format: string, image: string | null, price: number][] = [
  ['The Advertising Funnel Blueprint', 'book', '/samples/luxury-home.webp', 4900],
  ['Headline Construction Framework', 'guide', '/samples/computer.webp', 3700],
  ['The 6-Day YouTube Accelerator', 'mini_course', '/samples/helmet.webp', 2900],
  ['Grow an Agency Past Your Own Hours', 'video', '/samples/space.webp', 9700],
  ['The Practice Ladder', 'audio', '/samples/contractor.webp', 4700],
  ['Freelance Practice Builder', 'prompt_pack', null, 2700],
  ['Launch-Ready Checklist', 'checklist', '/samples/home-exterior.webp', 1900],
  ['Clean Books Workbook', 'workbook', null, 3900],
  ['Sales Page Template Kit', 'template', '/samples/computer.webp', 5900],
  ['Keep Them Coming Back', 'book', '/samples/interior.webp', 3900],
  ['Interview Success Blueprint', 'guide', '/samples/home-exterior.webp', 2900],
  ['From Idea to First Paying Customers', 'video', '/samples/luxury-home.webp', 12900],
];

export const SAMPLE_LISTINGS: MarketplaceCard[] = S.map(([name, format, image, price], i) => ({
  id: `sample-${i + 1}`,
  slug: `sample-${i + 1}`,
  name,
  format,
  category_id: null,
  image_url: image,
  transformation_description: '',
  short_description: '',
  price_cents: price,
  currency: 'usd',
  commission_type: 'percentage',
  commission_value: 4000,
  commission_display: '40%',
  estimated_commission_cents: Math.floor(price * 0.4),
  featured: false,
  is_sample: true,
  published_at: null,
  sales_page_url: null,
}));
