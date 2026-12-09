# Provider integration notes

This document covers the technical details of each external service. The setup steps are in [HANDOFF.md](HANDOFF.md), and the system design is in [AFFILIATE_SYSTEM.md](AFFILIATE_SYSTEM.md).

## Stripe

**Checkout (`POST /api/checkout`)**
- The browser sends `{ slug, requestId, clickId?, email? }`.
- The server resolves the product and the referral (from the `nl_vid` cookie and/or `clickId`), and writes a `checkout_sessions` snapshot holding the price, currency, commission rate, affiliate and click.
- It then creates a Checkout Session with:
  - `mode=payment` and `customer_creation=always`;
  - `client_reference_id=<checkout id>`;
  - metadata `checkout_id`, `product_id`, `affiliate_id` and `click_id`;
  - promotion codes disabled;
  - optional `automatic_tax`.
- The Stripe idempotency key is `checkout:<checkout id>`. The checkout row itself is unique per (client, product, requestId), so a double click returns the same session.
- **Price source.** By default the session uses `price_data` built from the product's database price. If a product has a Stripe Price ID, that price must be active, one-time, and exactly equal to the product price; otherwise checkout refuses with `price_mismatch`.

**Webhook (`POST /api/webhooks/stripe`)**
- The signature is verified with `stripe.webhooks.constructEvent` on the raw body, with Stripe's default 5-minute tolerance.
- Events are idempotent through `webhook_events (provider, external_event_id)`. A processing error returns HTTP 500 so Stripe retries for up to 3 days, and raises a critical alert.

| Event | Effect |
|---|---|
| `checkout.session.completed` / `async_payment_succeeded` | When `payment_status=paid`: order, fee lookup, entitlement, commission (from the snapshot), emails. When unpaid (delayed methods): the order stays `pending`. |
| `checkout.session.async_payment_failed` | Order and checkout marked failed. No commission, no access. |
| `checkout.session.expired` | Checkout marked expired. |
| `payment_intent.payment_failed` | Error recorded on the checkout. The customer can retry on Stripe's page. |
| `charge.refunded` | Cumulative refund recorded. Full refund: access revoked and commission reversed. Partial refund: commission reduced in proportion. |
| `charge.dispute.created` / `closed` | Access paused and commission held. Won: both restored. Lost: chargeback, access revoked and commission reversed. Dispute fees recorded. |
| `transfer.reversed` | Critical alert for a reversed affiliate payout. |

- **Out-of-order delivery.** If a refund or dispute arrives before the purchase event, the server finds the Checkout Session with `checkout.sessions.list({ payment_intent })` and records the order first. Payments not created by this platform (no `product_id` metadata) are ignored.
- **Fees.** The processing fee and net amount come from the latest charge's balance transaction. If Stripe has not settled them yet, the hourly `ledger-scheduled` job fills them in.

**Connect (payouts)**
- Affiliates get Express accounts: `accounts.create` with `type=express`, the `transfers` capability, and idempotency key `connect-account:<affiliate>`.
- Onboarding uses Account Links, and affiliates reach their Stripe dashboard through Login Links.
- Before every payout, the server re-reads `payouts_enabled` and the transfers capability.
- Transfers are created with `transfers.create` from the platform balance (separate charges and transfers), using `transfer_group=payout_<id>` and idempotency key `payout:<id>`.

## Cloudflare R2

- R2 is accessed through its S3-compatible API (`https://<account>.r2.cloudflarestorage.com`, region `auto`).
- **Downloads.** The private bucket holds deliverables. Customers receive presigned GET URLs that expire after `DOWNLOAD_URL_TTL_SECONDS` and force `Content-Disposition: attachment`. Each URL is issued only after the server re-checks:
  - the entitlement (active, not expired, within the download limit);
  - that the order is paid.

  Download counts are updated atomically in the database.
- **Uploads.** Admins upload through presigned PUT URLs. The signature covers the file size and type, and the object is checked with HEAD before it is recorded.
- **Existing files.** Admins can register an object key that is already in R2 (checked with HEAD).
- **Public bucket.** It holds product images and promotional material only.
- **Missing objects.** A missing file produces a clear error for the customer, with links to recovery and support, and a critical alert for the admin.

## Supabase

- **Auth.** Uses email and password with email confirmation. Duplicate signups are detected (Supabase returns an empty `identities` array) and the visitor is sent to log in. Sessions persist and refresh automatically through supabase-js.
- **Profile creation.** The `on_auth_user_created` trigger creates the profile and affiliate rows in the same transaction as the auth user.
- **Data access.** The server uses the service-role key, server-side only. The browser uses the anon key plus row-level security.
- **Realtime.** Pushes changes to `commissions`, `payouts`, `affiliate_products`, `affiliate_notifications` and `system_alerts`. RLS filters each subscriber's rows.

## Resend

- Emails are sent through `POST https://api.resend.com/emails`.
- **Failures.** An email failure never blocks fulfilment or accounting; it raises an alert instead. Customers can request a fresh download link from the thank-you page, or from `/order/recover` by entering their email. Both rotate the token, so older links stop working.

## Netlify

| Function | Route | Purpose |
|---|---|---|
| `go` | `/go/*` | Click tracking and redirect |
| `checkout` | `/api/checkout` | Create a Checkout Session |
| `stripe-webhook` | `/api/webhooks/stripe` | Stripe webhook |
| `download`, `order-status`, `order-resend`, `order-recover` | `/api/…` | Customer orders and downloads |
| `affiliate-onboard`, `affiliate-products`, `affiliate-payouts` | `/api/affiliate/…` | Affiliate actions |
| `admin-*` | `/api/admin/…` | Admin actions |
| `marketplace`, `contact`, `sitemap`, `health` | `/api/…`, `/sitemap.xml` | Public endpoints |
| `ledger-scheduled` | hourly | Commission approvals and fee backfill |
| `health-check-scheduled` | hourly | Health alerts |

Edge function `product-meta` adds SEO tags to `/marketplace/*`.
