# Nexus Luma ecosystem audit (9 December 2026)

Covers both deployments:

| Site | Repo | Netlify site | Address |
|---|---|---|---|
| Main website | `nexusluma365/NexusLumaMainWebsite` | `symphonious-gumption-48de71` | https://www.nexusluma.com |
| Affiliate Hub | `nexusluma365/NLAffiliateHub` (this repo) | `elegant-crumble-8f344d` | https://affiliates.nexusluma.com |

They stay separate on purpose. The hub's `/api/*` routes and React app would collide with the main site's functions if merged, and a separate site keeps the payment and affiliate system isolated from the marketing site. The main site's **Become an Affiliate** links (`/affiliate`, `/affiliates`, `/affiliate/*`) redirect to the hub's sign-up and login pages; query strings pass through.

Priorities: **Critical** blocks selling or exposes money/data; **High** must be fixed before taking real orders; **Medium** should be fixed soon; **Low** is housekeeping.

## 1. Findings

| # | Priority | Area | Finding | Status |
|---|---|---|---|---|
| C1 | Critical | Hub · uploads | Cloudflare R2 buckets only allow uploads from the old `elegant-crumble-8f344d.netlify.app` origin, so product image and file uploads fail with a CORS error on `affiliates.nexusluma.com`. | **Open, needs Cloudflare access.** Rule to apply is in §4. |
| C2 | Critical | Hub · catalog | No products exist, so affiliates can sign up but have nothing to promote and no checkout can run. | **Open, owner task** (after C1). |
| H1 | High | Main site · security | The main site is published from its repo root, so anyone could download its server function source, Google Apps Script source, internal docs, `package.json` and an old duplicate homepage (`index (1).html`). The source includes the Apps Script web-app URL that writes leads into the Google Sheet, so it can be called directly, bypassing the site. | **Fixed on branch** (paths return 404). Still recommended: redeploy the Apps Script as a new web-app version (new URL), keep that URL out of the repo (store it in a Netlify environment variable), and add a shared secret to the script. |
| H2 | High | Hub · payments | Stripe is in test mode. Live keys and live-mode webhooks are not configured. | **Open, needs owner** (live key, then the steps in §5). |
| H3 | High | Hub · legal | Terms, privacy, refund policy and affiliate agreement still contain bracketed placeholders. | **Open, needs owner/counsel.** |
| H4 | High | Hub · affiliate UX | The affiliate sidebar had 8 items (Dashboard, Marketplace, My Products, Analytics, Commissions, Payouts, Resources, Profile), with overlapping content. | **Fixed:** exactly 4 tabs (§2). |
| M1 | Medium | Hub · accounts | Affiliates could not change their email, and nothing would have kept `profiles.email` in step with a verified change. | **Fixed:** Account Settings email change + migration `20261212000000` (**migration not yet applied to production**). |
| M2 | Medium | Hub · database | Affiliates could rewrite `terms_accepted_at`, `application_date`, `created_at` and `last_provision_error` on their own row through the API (RLS allowed the update; the column guard did not cover these fields). Role, status, payout routing and tracking IDs were already protected. | **Fixed** in the same migration (**not yet applied**). |
| M3 | Medium | Hub · accounts | Supabase requires re-verification for password changes when the sign-in is older than 24 hours; the old page showed a raw error. | **Fixed:** emails a one-time code and asks for it. |
| M4 | Medium | Hub · affiliate UX | The Resources page listed marketing files for products the affiliate had stopped promoting. | **Fixed:** only currently promoted products. |
| M5 | Medium | Hub · admin UX | 13 flat admin menu items. | **Fixed:** 7 groups with tabs; new Sales Pages screen (§3). |
| M6 | Medium | Hub · payouts | `STRIPE_CONNECT_ENABLED=false`: affiliates can only be paid manually (PayPal etc.). | **Open, owner choice.** Enable Connect in Stripe, then set the variable to `true`. |
| M7 | Medium | Hub · monitoring | No uptime monitor on `/api/health`; `ADMIN_ALERT_EMAILS` unset (alerts go to `SUPPORT_EMAIL`). | **Open.** |
| L1 | Low | Hub · console | ⌘A admin shortcut threw `toLowerCase` errors on Chrome autofill events. | **Fixed** (deployed). |
| L2 | Low | Main site | Unlinked legacy pages remain public: `mobile-popup-fix.html`, `pricing_page_design.html`, `cart.html`, `checkout.html`. Not deleted, because external links or ads may still point at them. | **Open, owner decision.** |
| L3 | Low | Local workspace | Stale copies of other repos inside the main site folder (`Asset/NLAffiliateHub-main 2/`, `css/NexusLuma-Leads-main/`) are easy to edit by mistake. The first is git-ignored; the second is untracked. | **Open, owner decision.** |
| L4 | Low | Hub | `VITE_STRIPE_PUBLISHABLE_KEY` is not set (optional; only used for dashboard links). | Open. |

## 2. Affiliate experience (after this change)

Four tabs. Old URLs redirect, keeping their query string, so links in emails already sent and Stripe's return links still work.

| Tab | Route | Contents | Replaces |
|---|---|---|---|
| Dashboard | `/dashboard` | Welcome, attributed sales, total earned, pending, paid, product links with Copy, earnings chart, recent sales activity | Dashboard, Analytics |
| My Products | `/dashboard/my-products` | Selected products (image, price, commission %, estimated commission, tracking link, Copy, View Sales Page), product picker, marketing files, promotion guidelines. Product details: `/dashboard/product/:id` | My Products, Marketplace, Resources |
| Sales & Earnings | `/dashboard/earnings` | Every attributed sale: date, product, order reference, sale amount, commission, status (Pending, Approved, Paid, Refunded, Reversed), payout status; filters by status, product and date; payout history | Commissions, Payouts (history) |
| Account Settings | `/dashboard/settings` | Name, website, channel; verified email change; password change; payout account (Stripe Connect Express onboarding or PayPal/manual email); notification preference; sign out | Profile, Payouts (method) |

The two-product limit is enforced in the database (`select_affiliate_product`, concurrency-tested), not only in the UI. Removing a product keeps its history.

## 3. Admin experience (after this change)

| Group | Routes (tabs) |
|---|---|
| Overview | `/admin` · `/admin/analytics` |
| Products | `/admin/products` · `/admin/products/new` (one page: details, price and commission, cover image, product file, sales page, ownership → payment link and install reminder) · `/admin/products/new/advanced` and `/admin/products/:id/edit` (full 7-step editor for affiliate swipe copy, third-party licenses, thank-you pages and Stripe price IDs) |
| Affiliates | `/admin/affiliates` |
| Sales & Orders | `/admin/orders` · `/admin/customers` |
| Commissions & Payouts | `/admin/commissions` · `/admin/payouts` |
| Sales Pages (new) | `/admin/sales-pages`: each product's sales page, Pay URL and thank-you page; preview, copy, test checkout, server-side setup check, link to the editor's Sales Page step |
| Settings | `/admin/settings` · `/admin/integrations` · `/admin/health` · `/admin/audit-logs` |

No admin page or URL was removed.

## 4. What already worked and was kept unchanged

- **Payment model:** separate charges and transfers. Customers pay Nexus Luma through Stripe Checkout (no `transfer_data`/application fee); commissions are paid later by separate transfers, each with idempotency key `payout:<id>`.
- **Prices and commissions** come from server-side product records; Checkout never trusts client amounts. Promotion codes are disabled.
- **Webhooks** are signature-verified and recorded once per event id (`webhook_events`). Verified live on 9 Dec 2026: a signed test event was accepted, and unsigned requests get 400.
- **Commission lifecycle:** pending during the hold period (default 30 days) → approved → scheduled → paid. Refunds reduce or reverse; disputes hold, then release or reverse; a refund after payout is deducted from the next payout.
- **Attribution:** last eligible click per product within 30 days; server-set first-party cookie plus a click-ID fallback through checkout; no self-referral commission; bots and link previews ignored; abuse rate limit. Details in [AFFILIATE_SYSTEM.md](AFFILIATE_SYSTEM.md).
- **Delivery:** private R2 bucket, signed links that expire in minutes, a 256-bit emailed access token, and a recovery page (`/order/recover`).
- **Access control:** RLS on every table; users cannot change their own role, status, payout routing or tracking ID; admin endpoints check the role on the server.
- **Main website design**, lead questionnaire, booking flow and its own Stripe functions were not modified (only the affiliate links, redirects and the path blocklist).

R2 CORS rule to apply to **both** buckets (Cloudflare → R2 → bucket → Settings → CORS policy):

```json
[{"AllowedOrigins":["https://affiliates.nexusluma.com","https://elegant-crumble-8f344d.netlify.app"],"AllowedMethods":["PUT"],"AllowedHeaders":["content-type"],"MaxAgeSeconds":3600}]
```

## 5. Deployment and rollback

**Deploy order**

1. Apply `supabase/migrations/20261212000000_account_settings_hardening.sql` to production (Supabase SQL editor or `supabase db push`). The frontend works without it, but the email sync and the stricter column guard come from it.
2. Merge the hub branch into `main`; Netlify builds and publishes it.
3. Merge the main-site branch into `main`; Netlify publishes it.
4. Check: `/api/health` returns `ok`; `https://www.nexusluma.com/affiliate` reaches sign-up; `https://www.nexusluma.com/netlify/functions/_shared.js` returns 404; `https://www.nexusluma.com/api/stripe-config` still responds.

**Going live with Stripe** (only after the test-mode acceptance test in [HANDOFF §8](HANDOFF.md) passes)

1. Set `STRIPE_SECRET_KEY` to the live secret key in Netlify.
2. Create the live webhook endpoints at `https://affiliates.nexusluma.com/api/webhooks/stripe` and `/api/webhooks/stripe-connect` with the events listed in HANDOFF §4.2/§4.4, and set `STRIPE_WEBHOOK_SECRET` / `STRIPE_CONNECT_WEBHOOK_SECRET` to their signing secrets.
3. Redeploy, make one low-value real purchase, and refund it.

**Rollback**

- Code: Netlify → Deploys → pick the previous deploy → *Publish deploy* (instant), or revert the merge commit.
- Database: the migration's header contains the exact rollback SQL. It changes no data.
- Domain: `elegant-crumble-8f344d.netlify.app` keeps working; Supabase redirect URLs still allow it.
