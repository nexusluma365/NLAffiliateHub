/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string;
  readonly VITE_SUPABASE_ANON_KEY: string;
  readonly VITE_REWARDFUL_API_KEY: string;
  readonly VITE_REWARDFUL_PORTAL_URL?: string;
  readonly VITE_STRIPE_PUBLISHABLE_KEY?: string;
  readonly VITE_SUPPORT_EMAIL?: string;
  readonly VITE_R2_PUBLIC_BASE_URL?: string;
  readonly VITE_BRAND_LOGO_URL?: string;
  readonly VITE_HERO_IMAGE_URL?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
interface Window {
  rewardful?: (event: 'ready', cb: () => void) => void;
  Rewardful?: { referral?: string; affiliate?: { id?: string; token?: string } | false };
}
