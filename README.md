# Nexus Luma Affiliate Marketplace

This is a working affiliate marketplace for Nexus Luma LLC:
- Administrators publish licensed digital products.
- Affiliates sign up and get a tracked link for each product.
- Customers pay through Stripe Checkout.
- Rewardful attributes the sale and calculates the commission.
- Cloudflare R2 delivers the files only to paying customers.

[![Deploy to Netlify](https://www.netlify.com/img/deploy/button.svg)](https://app.netlify.com/start/deploy?repository=https://github.com/nexusluma365/NLAffiliateHub)

**Start here: [docs/HANDOFF.md](docs/HANDOFF.md)** covers the status table, setup for every service, the admin guide, the $97 / 50% acceptance test and the launch checklist.

Phase 3 adds the following:
- Affiliates see each sale as soon as Stripe confirms it ("Sale detected — commission verification pending"), and each commission once Rewardful confirms it. Updates arrive live through Supabase Realtime, with a notification bell.
- Affiliate and customer emails, and an affiliate email opt-out.
- Server-side affiliate approval.
- An admin Payouts page, an Integrations Setup Center and a System Health monitor.
- Registering existing R2 files.

Phase 2 adds the premium brand frontend: a cinematic homepage, the marketplace, product opportunity pages, the affiliate dashboard and promotion center, an admin product wizard, SEO, and accessibility work. See **[docs/PHASE2.md](docs/PHASE2.md)** for the redesign, the acceptance journeys and deployment steps.

**Stack:**
- Frontend: React, TypeScript, Vite, Tailwind, React Router
- Data and auth: Supabase (Postgres, Auth, RLS)
- Server: Netlify Functions
- Payments: Stripe Checkout and webhooks
- Affiliate tracking: Rewardful
- File storage: Cloudflare R2
- Email: Resend
- Validation: Zod

See **[docs/INTEGRATIONS.md](docs/INTEGRATIONS.md)** for the provider capabilities that were verified and the limitations that were worked around.

## Project layout

```
shared/        Code used by both browser and server (validation, money, redirects, referral links)
server/        Server-only code (no browser access)
  clients/     Rewardful, Stripe, R2, Resend adapters
  services/    Business logic: checkout, webhooks, onboarding, publishing, uploads, downloads, commissions
  repo/        Persistence (Supabase service-role implementation and in-memory test double)
netlify/functions/   HTTP entry points (/api/*) and the hourly Rewardful sync
src/           React app (public site, /dashboard, /admin, checkout and download pages)
supabase/      Migrations, development seed (24 labelled sample listings), RLS tests
tests/         Vitest suite
```

## Setup

1. **Supabase**
   1. Create a project.
   2. Apply the migration: `supabase db push`, or paste `supabase/migrations/*.sql` into the SQL editor.
   3. For development only, load `supabase/seed.sql`.
   4. Under Auth, enable email confirmation and add the redirect URLs listed in INTEGRATIONS.md.
2. **Stripe**
   1. Add a webhook endpoint `https://<site>/api/webhooks/stripe` with the events listed in INTEGRATIONS.md.
   2. Copy its signing secret.
3. **Rewardful**
   1. Connect Rewardful to the same Stripe account.
   2. Create your campaign(s).
   3. Add a webhook endpoint `https://<site>/api/webhooks/rewardful` with the listed events.
   4. Copy the public API key, the API Secret, and the webhook signing secret.
   5. Add your site's hostname to `REWARDFUL_TRACKED_HOSTS`.
4. **Cloudflare R2**
   1. Create a private bucket and a public bucket.
   2. Give the public bucket a custom domain or r2.dev URL.
   3. Create an API token scoped to both buckets.
   4. Apply the CORS rule from INTEGRATIONS.md.
5. **Resend:** verify your sending domain.
6. **Netlify**
   1. Connect the repository.
   2. Set every variable from `.env.example`. The `VITE_*` variables must be present at build time.
   3. Deploy.
7. **First administrator**
   1. Sign up on the site and verify your email.
   2. Run `SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… ADMIN_EMAILS=you@… npm run provision-admin`.
8. **Production clean-up:** remove the sample listings with `delete from products where is_sample;`.

### Deploying on Netlify

1. In Netlify, choose **Add new site → Import an existing project → GitHub**, then pick `nexusluma365/NLAffiliateHub`, branch `main`. Netlify reads `netlify.toml` for the settings: build `npm run build`, publish `dist`, functions in `netlify/functions`, edge functions in `netlify/edge-functions`, Node 20.
2. In **Site configuration → Environment variables**, add every variable from `.env.example`. Set `APP_BASE_URL` to the site's final `https://` address.
3. Choose **Deploys → Trigger deploy**. You must redeploy after any change to a `VITE_*` variable.
4. Register the webhook URLs on the deployed domain: `/api/webhooks/stripe` and `/api/webhooks/rewardful`.
5. Sign in as the administrator, then open **Admin → Integrations** and test each connection.

The full checklist is in [docs/HANDOFF.md](docs/HANDOFF.md) §3. The site builds without any variables set, but sign-in, checkout and the dashboards need them.

Local development: `npm install`, copy `.env.example` to `.env`, fill it in, then run `npx netlify dev`. This serves the app and `/api/*` on port 8888.

**Local demo mode (no credentials needed):** `npm run dev:demo` serves the app at http://localhost:5480. A small in-memory demo backend runs at http://localhost:5481 and stands in for Supabase and `/api/*`; it holds labelled demo data (`scripts/local-demo-server.mjs`). You can sign in with any email; an email that contains "admin" opens the admin area. Checkout, uploads and emails are disabled. Change the ports with `APP_PORT` and `DEMO_API_PORT`.

## Publishing a product (no code changes)

1. Go to **Admin → Products → New product**, fill in the form, and save.
2. Upload the product file, images, and license document.
3. Map the product to a Rewardful campaign.
4. Set the license to **Verified**.
5. Click **Publish**. The server checks:
   - the required fields are filled in
   - the license is verified and its document is on file
   - the Stripe configuration works (an optional Price ID must exactly match the price)
   - the sales page is on a tracked host and the Rewardful campaign pays the advertised commission
   - the deliverable files exist in R2 with their recorded size
   - the product is not a sample listing
6. If every check passes, the product appears in the marketplace, and affiliates get their links automatically.

The hosted sales page is `/offer/<slug>`. You can use an external page instead if it runs `rw.js`, is on a tracked host, and starts checkout through `POST /api/checkout`.

## Tests

```
npm test          # 89 Vitest tests (provider stand-ins): Phase 1 scenarios, journeys A–E, Phase 3 live commissions/alerts/integrations
npm run test:ui   # responsive layout smoke at 375/768/1024/1440 (see docs/PHASE2.md §7)
npm run test:db   # migration + seed + RLS/trigger assertions against a throwaway local PostgreSQL
npm run typecheck
npm run build
```

| Required scenario | Where it is tested |
|---|---|
| 1 Registration · 2 Duplicates · 3 Selection survives signup · 4 Referral link · 5 Isolation | `tests/affiliate.test.ts`, with RLS isolation in `supabase/tests/rls_test.sql` |
| 6 Admin creates product · 7 Publish validation · 8/9 Marketplace visibility · 10 Server pricing | `tests/catalog.test.ts`, plus RLS checks |
| 11–16 Orders, entitlements, duplicate webhooks, downloads, refunds | `tests/orders.test.ts` |
| 17 Reconciliation · 18 Never falsely paid · 19 Third-party failures | `tests/orders.test.ts`, `tests/affiliate.test.ts`, and a DB CHECK constraint |

The provided brief was cut off at scenario 19 ("Failed third-party API calls"). Any later scenarios were not available.

## Security summary

- RLS is on for every table. Affiliates never see orders, customers, or deliverables, and they cannot change their tracking identity, status, or role (enforced by triggers).
- Admin endpoints verify the Supabase JWT and check the admin role on the server.
- Stripe and Rewardful webhooks verify signatures and are processed idempotently.
- Checkout and download requests are rate limited in Postgres, and state-changing requests are checked for same-origin.
- Redirects after login go only to allow-listed paths in the app.
- Download tokens are 256-bit random values stored only as hashes, and download URLs expire within minutes.
- Logs are structured JSON with secrets redacted. Users only see safe error messages.
- Every admin change is written to the audit log by database triggers.

## Before launch

- The legal pages (`/terms`, `/privacy`, `/affiliate-agreement`, `/refund-policy`) are templates marked for review by counsel.
- Do a live end-to-end test in Stripe test mode with Rewardful connected: affiliate link → purchase → `referral.converted` / `commission.created` webhooks → refund → `commission.voided`. This confirms the payload field paths noted in INTEGRATIONS.md.
