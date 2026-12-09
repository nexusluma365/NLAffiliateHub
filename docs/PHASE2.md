# Phase 2 — Frontend redesign: what changed, how to verify, and how to deploy

> **Note (December 2026):** this document describes the Phase 2 design work. References to Rewardful, `?via=` links and Rewardful campaigns are superseded: tracking, commissions and payouts are now first-party. See [AFFILIATE_SYSTEM.md](AFFILIATE_SYSTEM.md) and [HANDOFF.md](HANDOFF.md).

## 1. What Phase 1 already provided (all of it is still in place)

Before any design work, the existing project was inventoried and its baseline was committed.

| Area | Phase 1 implementation | Phase 2 status |
|---|---|---|
| Routes | 37 routes covering the public site, `/dashboard/*`, `/admin/*`, and the checkout and download pages | All kept. Same paths and the same role guards |
| Auth | Supabase email and password sign-in with email verification. The product a visitor chose is preserved through signup and login | Kept: the same `signUp`, `signInWithPassword` and redirect helpers. The UI was rebuilt and now has a password visibility toggle |
| Supabase | RLS on every table, the publish guard trigger, the `admin_metrics` and `affiliate_product_performance` RPCs | Kept. One additive migration (§3) |
| Stripe | `/api/checkout` (server-priced) and `/api/webhooks/stripe` (signature-verified, idempotent) | Unchanged |
| Rewardful | `rw.js` on every page, the referral ID sent as `client_reference_id`, onboarding/SSO/sync, webhooks | Unchanged. The script stays in `index.html` |
| R2 | Presigned uploads that the server verifies; short-lived download URLs tied to an entitlement | Unchanged. The admin wizard uses the same `/api/admin/uploads` flow |
| Tests | 57 Vitest tests and the RLS SQL suite | All still pass. Now 70 Vitest tests, plus new SQL assertions and a browser layout suite |

No API contract was changed. `git diff` against the Phase 1 baseline for `server/`, `netlify/functions/`, and the
existing migration shows only additions: marketplace sort and filter parameters, and new repo fields.

## 2. Design system

- **Brand reference.** The design follows the nexusluma.com hero:
  - a near-black canvas with a translucent header carrying the logo and a letter-spaced NEXUS LUMA wordmark
  - heavy Apple-style headlines with tight tracking, in mixed case
  - a pale-cyan-to-blue gradient on the second headline line
  - letter-spaced cyan eyebrows above headings
  - solid blue pill CTAs with a soft glow, and outlined secondary pills
  - a space and planet backdrop with a giant word filled with the image
- **Tokens.** These live in `tailwind.config.js`:

  | Token | Value |
  |---|---|
  | `night` | `#04060C` |
  | `ink` | `#0B0C10` |
  | `deep` | `#0B1426` |
  | `accent` | `#2F66EA` |
  | `glow` | `#69B7FF` |
  | `sky` | `#9FD0EA` |
  | `mist` | `#A7B4CB` |
  | `line` | `rgba(255,255,255,.10)` |

  Change them there and the whole app follows.
- **Type.** SF Pro on Apple devices. Everywhere else it uses self-hosted Inter Variable (`@fontsource-variable/inter`), so there is no request to a third-party font host.
- **Brand assets.** `VITE_BRAND_LOGO_URL` and `VITE_HERO_IMAGE_URL` default to the nexusluma.com logo and astronaut image.
  - For speed, copy them into `/public/brand/` and point the variables there.
  - If an asset fails to load, an SVG logo mark and a pure-CSS planet horizon render instead. The layout tests run with this fallback.
- **Shared components** (in `src/components/ui.tsx`):
  - Alert, Badge and StatusBadge, Stat, Skeleton and CardSkeleton
  - Toast (an `aria-live` region), CopyButton (copies with a confirmation toast)
  - Tabs (ARIA tabs with arrow keys), Accordion, PasswordInput, Reveal, EmptyState, Pagination, PageHeader, Logo
  - Icons are inline SVG in `icons.tsx`.
- **Motion** (all respects `prefers-reduced-motion`):
  - `src/lib/parallax.ts` runs one passive scroll listener on requestAnimationFrame and sets `--py` on each layer.
  - Parallax is turned off on small touch screens.
  - The hero cards follow the pointer only on desktop.
  - Reveal-on-scroll uses IntersectionObserver.
  - Everything else is CSS: drift, aurora, the dashed diagram lines, shimmer skeletons, and accordion transitions.
- **Layouts:**
  - The public header is sticky and blurred. It shows the full navigation from 1280px up; below that a drawer opens, with focus trapping, Escape to close, and body scroll locked.
  - The affiliate and admin areas share one shell: a sidebar from 1024px up, a sticky top bar, and a drawer on mobile.

## 3. Additive backend changes (needed by the new UI)

| Change | Why |
|---|---|
| Migration `20261208100000_phase2_marketplace_and_site_content.sql` adds the generated column `products.estimated_commission_cents` and two indexes | Sorting and filtering by "commission per sale" |
| The same migration adds RLS policy `settings_public_read` for `platform_settings` keys that start with `public.` | Admin-editable FAQ and policy copy that visitors can read. Every other setting stays admin-only, and a SQL test asserts this |
| `/api/marketplace` accepts `sort`, `commissionType`, `minCommissionCents`, `maxCommissionCents`, `real=1`. The response adds `published_at` | Marketplace sorting and filters. The homepage uses `real=1` so sample listings never appear as featured |
| `netlify/functions/sitemap.ts` | A dynamic sitemap of published products that are not samples |
| `netlify/edge-functions/product-meta.ts` | Product-specific title, description, Open Graph tags and Product JSON-LD for `/marketplace/:slug` |
| `scripts/prerender-head.ts` (runs after `vite build`) | Static `<head>` metadata for every public route |

## 4. SEO and performance

The app is a client-rendered SPA. For search and link previews:
1. A build-time head prerender writes `dist/<route>/index.html` with the route's own title, description, canonical URL, Open Graph and Twitter tags.
2. The edge function injects real product metadata and Product JSON-LD for each product page when it is requested.
3. `useSeo` keeps the `<head>` correct during client-side navigation.
4. `/sitemap.xml` (dynamic) and `robots.txt` are served.
5. Private areas are kept out of search results by a `noindex` meta tag, an `X-Robots-Tag` header (set in `netlify.toml`), and `robots.txt` disallow rules.

Limitation: the body content of public pages still renders on the client. Crawlers that don't run JavaScript see the
metadata and a short `<noscript>` summary, not the full page. Full server rendering would mean moving to an SSR framework,
and this phase did not do that so the existing architecture stays intact.

Performance measures:
- Route-level code splitting: every page except Home is loaded lazily.
- Separate cached chunks for react, supabase and zod. The main entry is 81 kB (25 kB gzipped).
- Long cache headers on `/assets/*`.
- Images load lazily and decode asynchronously.
- No 3D or WebGL libraries are used.

## 5. Accessibility (aiming for WCAG 2.2 AA)

- Semantic landmarks and a skip link.
- One `h1` per page, with sections labelled.
- Visible focus rings via `:focus-visible`.
- Tap targets are 44px or larger.
- Labelled form controls. Validation errors use `aria-invalid` and `aria-describedby` with `role="alert"`, and focus moves to the first invalid field.
- Toasts and status messages announce through live regions.
- ARIA tabs and accordion with full keyboard support.
- The drawer is a modal dialog that traps focus.
- Meaningful images have alt text; decorative layers are `aria-hidden`.
- Reduced-motion users get a static page.

## 6. Acceptance journeys: what is verified, and what still needs live credentials

| Journey | Automated now | Still needs live credentials |
|---|---|---|
| **A: new affiliate** (homepage → offer → register → promotion center) | `tests/journeys.test.ts` A: the marketplace lists the product → the signup schema validates → the verification URL carries the product → the destination after login is that product's promotion center → onboarding creates a tracked link. UI smoke: the home, marketplace, signup and promotion center screens render at four widths | Real Supabase signup and verification email; the redirect URL allowlist in Supabase; real Rewardful affiliate creation |
| **B: existing affiliate** (copy link, open sales page) | Journey B: the copied value is the backend `referral_url`, built from the product's sales page plus their own token, and never the untracked URL. UI: the My Products card copies `referral_url` and shows a toast | A real Rewardful link token, and `rw.js` recording a visit on your domain |
| **C: customer** (affiliate link → Stripe → download) | Journey C: the referral is passed as `client_reference_id`; the price comes from the server; the verified webhook fulfils the order; the emailed token gives a signed R2 URL | Stripe test-mode checkout and webhook delivery; Rewardful's Stripe connection; Resend email delivery; real R2 presigning |
| **D: administrator** (create → upload → publish → listed) | Journey D: a draft is hidden; presigned upload is verified; license is set; publish checks pass; the product appears in the marketplace. RLS tests: only the service role can publish | The R2 bucket CORS rule for browser PUTs; the Stripe key; the Rewardful campaign API; a real admin account |
| **E: commission** (attributed and shown with the right status) | Journey E: `referral.converted` and `commission.created/updated/paid` webhooks move the status pending → approved → paid, tied to the affiliate and the product. "Paid" requires a provider timestamp, enforced in code and by a DB CHECK | Real Rewardful webhook payloads (confirm the nested `sale.referral.id` path) and a real payout run |

No integration has been confirmed against a live provider account. The tests use fakes that follow the documented
APIs. Run the live checklist below in test mode before launch.

## 7. Build and test results (this delivery)

```
npm test           → 70 passed (5 files): Phase 1 suites + journeys A–E + sorting, SEO and site-content tests
npm run test:db    → ALL RLS TESTS PASSED (both migrations, plus new SQL tests for the generated column and public-settings RLS)
npm run typecheck  → clean (browser and server projects)
npm run build      → success; head prerendered for 9 public routes
npm run test:ui    → 22 routes × 375/768/1024/1440px: no horizontal overflow, no console errors,
                     the mobile drawer opens and closes with Escape, the FAQ accordion expands
```

`test:ui` checks layout only. It serves the production build against clearly labelled fixture data.
The command is `VITE_SUPABASE_URL=http://supabase.test VITE_SUPABASE_ANON_KEY=test npm run build && npm run test:ui`,
and it needs a local Chrome (set `CHROME_PATH` if Chrome is not at `/usr/bin/google-chrome`).

## 8. Deployment

1. Apply the new migration: `supabase db push`, or run `supabase/migrations/20261208100000_*.sql`.
2. In Netlify, add the new optional variables `VITE_BRAND_LOGO_URL` and `VITE_HERO_IMAGE_URL`. Copying the assets into `/public/brand/` is recommended.
3. Make sure `APP_BASE_URL` is set at **build** time: the head prerender and `robots.txt` use it for canonical and sitemap URLs.
4. Edge functions need `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `APP_BASE_URL`. These are the same variables as before, and Netlify exposes them to edge functions.
5. Deploy. Then submit `https://<site>/sitemap.xml` in Google Search Console.
6. In **Admin → Settings → Site content & program policies**, enter the real fee, payout schedule, minimum and refund window text. Until you do, the defaults make no promises about them.
7. **Live test-mode checklist:**
   1. Sign up as an affiliate from a product card and confirm you land on that product's promotion center.
   2. Copy the link and open it in a private window.
   3. Buy with Stripe test card 4242…
   4. Confirm the download email arrives and the download works.
   5. Check Rewardful for the referral and commission, and that the dashboard shows them as pending.
   6. Refund in Stripe. The commission should show as reversed after the webhook or the hourly sync.
