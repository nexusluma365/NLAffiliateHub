/** What kind of digital product it is. Drives the marketplace badge and the cover mockup. */
export const PRODUCT_FORMATS = [
  { id: 'book', label: 'Book' },
  { id: 'guide', label: 'Guide' },
  { id: 'workbook', label: 'Workbook' },
  { id: 'checklist', label: 'Checklist' },
  { id: 'template', label: 'Template' },
  { id: 'mini_course', label: 'Mini-Course' },
  { id: 'video', label: 'Video' },
  { id: 'audio', label: 'Audio' },
  { id: 'prompt_pack', label: 'Prompt Pack' },
] as const;

export type ProductFormat = (typeof PRODUCT_FORMATS)[number]['id'];
export const FORMAT_IDS = PRODUCT_FORMATS.map((f) => f.id) as [ProductFormat, ...ProductFormat[]];
export const DEFAULT_FORMAT: ProductFormat = 'guide';
export const formatLabel = (f: string | null | undefined) => PRODUCT_FORMATS.find((x) => x.id === f)?.label ?? 'Guide';
