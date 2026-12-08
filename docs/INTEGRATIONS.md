# Integration notes, verified capabilities and limitations

This document records what each third-party integration does, which documented features it relies
on, and where the requested behaviour had to be adapted because a provider does not support it.
API facts were checked against the providers' current documentation (December 2026). Re-verify
anything marked **verify before go-live** in a sandbox before launch.

## Rewardful (affiliate system of record)

**Endpoints used.** All calls go to `https://api.getrewardful.com/v1` with HTTP Basic auth (API Secret
as username, empty password). The app calls only these documented endpoints:

| Purpose | Endpoint |
|---|---|
| Find an existing affiliate (prevents duplicates) | `GET /affiliates?email=` |
| Create an affiliate | `POST /affiliates` (`first_name`, `last_name`, `email`, optional `campaign_id`) |
| Read an affiliate, its links, and its PayPal/Wise payout fields | `GET /affiliates/:id` |
| Magic-link login to the hosted portal | `GET /affiliates/:id/sso` (single use, about 1 minute, redirect only, never embed) |
| Campaign mapping and commission check | `GET /campaigns`, `GET /campaigns/:id` |
| Commission reconciliation | `GET /commissions` (with `expand[]=sale`) |
| In-flight payouts | `GET /payouts?state=processing` (with `expand[]=commissions`) |

Rewardful allows about 45 requests per 30 seconds. The client retries 429 and 5xx responses with
backoff, and the hourly sync is limited in how many pages it reads.

**Tracking and attribution.** These use Rewardful's documented Stripe Checkout integration:
- `index.html` loads `rw.js` on every page.
- When a visitor arrives with `?via=<token>`, Rewardful sets its referral cookie.
- The hosted sales page (`/offer/:slug`) reads `Rewardful.referral` and sends it to `/api/checkout`.
- The server passes it to Stripe as `client_reference_id`, and only when it is a valid UUID, because Stripe rejects blank values.
- Rewardful must be connected to the same Stripe account in the Rewardful dashboard. Through that connection Rewardful detects the conversion, works out the commission, and adjusts it when Stripe reports refunds.

**Showing the sale before Rewardful confirms it.** Rewardful's JavaScript API documents `Rewardful.affiliate` ({ id, name, first_name, last_name, token }, or `false` when the visitor wasn't referred). See developers.rewardful.com/javascript-api/overview.
- The sales page sends `Rewardful.affiliate.id` to checkout together with the referral. The server stores it in the Stripe session metadata as `rewardful_affiliate`.
- When Stripe confirms payment, the attribution is recorded with `attribution_source = 'checkout_candidate'`. The named affiliate sees "Sale detected — commission verification pending" right away.
- This value comes from the browser, so it is only a hint:
  - it never creates a commission;
  - a database CHECK constraint stops it from ever being marked `confirmed`;
  - `referral.converted` or the commission's `sale.affiliate.id` from Rewardful replaces it.
- A buyer could put another affiliate's ID in the hint, but only by completing a real payment. That affiliate would see an entry clearly marked unverified, and if Rewardful never confirms it, the health monitor flags it after 24 hours.

**Webhooks.** The endpoint is `/api/webhooks/rewardful`. The signature in `X-Rewardful-Signature` is
checked as an HMAC-SHA256 hex digest of the raw body. Subscribe to these events:
- `referral.converted`
- `commission.created`, `commission.updated`, `commission.paid`, `commission.voided`
- `payout.updated`, `payout.due`, `payout.paid`
- `affiliate.updated`

Payloads have the form `{ event: { id, type }, object }`, where `object` is the same shape as the REST
resource. Commission → sale → `affiliate.id` and `referral.id` are taken from the REST representation.
**Verify before go-live:** confirm these nested fields in a test webhook delivery.

### Limitations and the workarounds used

1. **No per-product links in the API.**
   - Rewardful tracks an affiliate token on any page that runs `rw.js`, and creating extra links needs the Growth plan.
   - Workaround: each product's promotional link is its sales page URL with `?via=<affiliate token>` added. This is the documented link format.
   - Sales pages must be on a host listed in `REWARDFUL_TRACKED_HOSTS`. Publishing is blocked for any other host.
   - Admins never have to create links by hand.

2. **One campaign per affiliate.** The affiliate's campaign sets the commission Rewardful pays. Two safeguards follow:
   - Publishing checks that the product's mapped campaign pays exactly the commission the listing advertises.
   - If an affiliate's campaign differs from the product's campaign, the enrollment is marked `campaign_conflict` and no link is issued, so the affiliate never gets a link with terms that will not be honoured.
   - The simplest setup is one program-wide campaign. With several commission tiers, an admin moves affiliates between campaigns in Rewardful.
   - Rewardful's documented campaign object has one `commission_percent` (or one fixed `commission_amount_cents`), and its commission object identifies the campaign used. Its docs do not describe product-specific rate overrides for one affiliate. Different campaigns can segment affiliates by rate; this app intentionally does not issue cross-campaign product links.

3. **Traffic numbers are per link, not per product.** Visitor and lead counts cover the affiliate's whole link. Per-product conversions and commissions come from local attribution records matched to Rewardful referrals. The UI labels per-product visits as unavailable.

4. **Payouts.**
   - Rewardful records commissions (`pending → due → paid`, or `voided`). Payouts are sent from the Rewardful dashboard through PayPal mass payouts or Wise, depending on plan and setup.
   - The app never calls `PUT /payouts/:id/pay` and never marks a commission paid itself. A commission shows as **Paid** only when Rewardful reports `state = paid` with a `paid_at` date, and a database CHECK constraint enforces this.
   - A payout in `processing` shows its commissions as **Scheduled**.
   - Stripe Connect is deliberately not used.

5. **Sale amounts are never edited.** Refund adjustments come from Rewardful's own Stripe connection, so the app does not call the Sales API.

## Stripe

- **Checkout.** Sessions are created only on the server (`/api/checkout`).
  - The amount always comes from `products.price_cents`.
  - When an optional Stripe Price ID is set, it must be an active one-time price that exactly matches the product price, both when publishing and when checking out.
  - Promotion codes are turned off.
  - `customer_creation: 'always'` links each purchase to a Stripe Customer.
  - The Stripe customer ID is also stored on the order. Rewardful's documented sale/referral object includes `stripe_customer_id`, which lets commissions for multiple products be matched to the exact Checkout Session order even when purchases share one referral ID.
- **Webhooks.** The endpoint is `/api/webhooks/stripe`, and the signature is checked with `stripe.webhooks.constructEvent` against the raw body. Subscribe to:
  - `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`
  - `charge.refunded`, `charge.dispute.created`, `charge.dispute.closed`
- **Fulfilment.** Access is granted only when the session's `payment_status` is `paid`. Visiting `/checkout/success` only displays status.
- **Idempotency.** Three database constraints prevent duplicates: the `(provider, external_event_id)` unique key, unique `orders.stripe_checkout_session_id`, and unique `download_entitlements.order_id`. A failed event returns 500 so Stripe retries it.
- **Refund policy in code.**
  - A full refund revokes access and reverses the attribution.
  - A partial refund records the refunded amount and keeps access.
  - An open dispute pauses access. A won dispute restores it, and a lost one revokes it.

## Cloudflare R2

- There are two buckets. The **private** bucket holds deliverables and license documents, and has no public access. The **public** bucket holds images and marketing resources and is served from `R2_PUBLIC_BASE_URL`.
- **Uploads.**
  1. The server checks the file name, extension, MIME type (which must match the extension), and size limit.
  2. It issues a 15-minute presigned PUT URL, signed with the Content-Type and Content-Length.
  3. The browser uploads the file directly to R2.
  4. The server `HEAD`s the object and records it only if the stored size and type pass the policy.
- **Required R2 CORS rule** (on both buckets):
  ```json
  [{ "AllowedOrigins": ["https://affiliates.example.com"], "AllowedMethods": ["PUT"], "AllowedHeaders": ["content-type"], "MaxAgeSeconds": 3600 }]
  ```
- **Downloads.**
  1. The customer authenticates with the emailed token (stored only as a SHA-256 hash) or with a signed-in account linked to the customer record.
  2. The server re-checks that the entitlement is active, has not expired, is within its download limit, and that the order is paid.
  3. It counts the download atomically in the database.
  4. It returns a presigned GET URL that is valid for `DOWNLOAD_URL_TTL_SECONDS`.
- **Limitation:** file contents are not scanned for malware and magic bytes are not checked. Only admins can upload. Add a scanning step, such as a Cloudflare Worker, if you need one.

## Supabase

- **Auth.** Email confirmation must be **enabled**. Add these redirect URLs:
  - `https://<site>/affiliate/login`
  - `https://<site>/affiliate/reset-password`
- **Duplicate signups.** Supabase does not return an error for an existing email; it returns a user with an empty `identities` array. The app detects this and sends the visitor to log in, keeping the product they chose.
- **Row Level Security** is on for every table. Run `npm run test:db` to check the policies.
- **Publishing.** A trigger rejects any change to `status = 'published'` that does not use the service role, so publishing always goes through `/api/admin/publish` and its checks. The same trigger locks price, commission, campaign, checkout configuration, slug, and sales page while a product is live.

## Resend

Purchase and contact emails are sent through `POST https://api.resend.com/emails`. If an email fails,
fulfilment still completes. Customers can request a fresh link from the success page, which rotates
the token.
