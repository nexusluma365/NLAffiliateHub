# Nexus Luma Affiliate Hub

An affiliate marketplace for digital products owned by Nexus Luma LLC. It works like ClickBank's tracking and purchasing flow, but sells only Nexus Luma's own products.

- **Affiliates** sign up, choose up to **two** products, and copy their unique tracking links (`/go/<product>?ref=NL-AF-001234`). They see live clicks, Stripe-confirmed sales, commissions and payouts.
- **Customers** click a link, read the offer, pay once through **Stripe Checkout**, and download the product right away from private **Cloudflare R2** storage. A link is also emailed.
- **Admins** manage products, prices, commission rates, affiliates, sales, refunds, chargebacks, commissions and payouts, with a full revenue breakdown. No code changes are needed.

**Start here:**

| Document | Covers |
|---|---|
| [docs/HANDOFF.md](docs/HANDOFF.md) | Setup and launch, step by step |
| [docs/SELLING_GUIDE.md](docs/SELLING_GUIDE.md) | Adding products, Buy Now on external sales pages, thank-you pages, tracking and payouts |
| [docs/AFFILIATE_SYSTEM.md](docs/AFFILIATE_SYSTEM.md) | Attribution model, commission ledger, payouts, data model, security |
| [docs/TESTING.md](docs/TESTING.md) | Test report |
| [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md) | Stripe, R2, Supabase, Resend and Netlify details |

## Stack

| Layer | Technology |
|---|---|
| Frontend | React 18, TypeScript, Vite, Tailwind, React Router |
| Data and auth | Supabase (Postgres, Auth, Row Level Security, Realtime) |
| Server | Netlify Functions (Node 22), including hourly scheduled functions |
| Payments | Stripe Checkout and webhooks. Affiliate payouts through Stripe Connect Express, or manual (e.g. PayPal) with a recorded reference |
| Files | Cloudflare R2 (private bucket, short-lived signed downloads) |
| Email | Resend |

## Project layout

```
shared/              Code used by browser and server (validation, money math, tracking links, redirects)
server/              Server-only code
  clients/           Stripe, R2, Resend adapters
  services/          tracking, checkout, stripeWebhook, commissions, payouts, affiliates, downloads, publish, health
  repo/              Supabase implementation (calls the SQL functions) + in-memory test double
netlify/functions/   HTTP entry points (/go/*, /api/*) and hourly jobs
src/                 React app (public site, /dashboard, /admin, checkout and download pages)
supabase/            Migrations (apply in order), dev seed, RLS/ledger tests
tests/               Vitest suite
scripts/             test-db.sh, ui-smoke, deploy-preflight, provision-admin, local demo
```

## Commands

```bash
npm ci
npm run dev:demo     # local UI with an in-memory demo backend (no accounts needed) → http://localhost:5480
npx netlify dev      # full local stack with your .env (http://localhost:8888)
npm run typecheck
npm test             # 128 unit/integration tests (providers simulated)
npm run test:embed   # sales-page script in real Chrome (set CHROME_PATH)
npm run test:db      # migrations + RLS + ledger + concurrency tests on a throwaway local PostgreSQL
npm run build
npm run preflight    # checks production env vars without printing secrets
npm run provision-admin   # grant the admin role (see HANDOFF §3.9)
```

## Not yet verified live

Nothing has been run against your real Stripe, Supabase, R2, Resend or Netlify accounts yet, because no credentials were available. Run the acceptance test in [HANDOFF §8](docs/HANDOFF.md#8-acceptance-test-live-services-stripe-test-mode) in Stripe test mode before taking real orders. The legal pages also contain bracketed placeholders that must be reviewed by counsel.
