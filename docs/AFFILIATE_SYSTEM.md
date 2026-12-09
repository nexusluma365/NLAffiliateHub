# How the affiliate system works

This document describes how Nexus Luma tracks referrals, records commissions and pays affiliates. Setup steps are in [HANDOFF.md](HANDOFF.md); the test report is in [TESTING.md](TESTING.md).

## 1. Why the platform tracks affiliates itself

The previous version used Rewardful as the system of record. Three requirements could not be met that way:

- **Different commission rates per product.** Rewardful assigns each affiliate to one campaign with one rate, so one affiliate cannot earn 50% on one product and 30% on another.
- **Per-product links and click counts.** Rewardful tracks one link per affiliate. The platform needs `/go/<product>?ref=NL-AF-000123` for each product, with clicks counted per product.
- **The two-product limit and the "replace a product" workflow.**

The platform now records clicks, attributes sales, calculates commissions and runs payouts itself. Stripe remains the only payment system, and Rewardful is no longer used. You can cancel the Rewardful subscription after launch. The old `commission_snapshots` table and the `rewardful_*` columns are kept, unused, so no historical data is lost.

## 2. The three journeys

**Affiliate: sign up → choose products → copy links → promote → track earnings**

1. The affiliate signs up and verifies their email (Supabase Auth). A database trigger creates the profile and the affiliate record in the same transaction, so no account is left half-created. Each affiliate gets a permanent ID such as `NL-AF-001234`.
2. With `AFFILIATE_AUTO_APPROVE=true` the account is active right after verification. Otherwise an admin approves it in Admin → Affiliates.
3. In the marketplace, the affiliate opens a product and clicks **Promote This Product**. The server checks the selection limit, and the database enforces it under a row lock. The tracking link `https://<site>/go/<slug>?ref=NL-AF-001234` is created immediately.
4. If two products are already selected, the page asks which one to replace. The replacement happens in one database transaction. The replaced product's clicks, sales and commissions stay visible under "Previously promoted".

**Customer: view offer → checkout → download**

1. The customer clicks an affiliate link. `/go/…` records the click, sets a first-party cookie and redirects to the sales page (`/offer/<slug>` by default).
2. The customer clicks **Get Instant Access**. The server creates one Stripe Checkout Session using the price and commission rate from the database, and charges the card.
3. Stripe's signed webhook confirms the payment. The server records the order, the download access and the commission.
4. The thank-you page shows a **Download Product** button. The customer also receives an email with a private download link. Customers who lose the link can request a new one at `/order/recover`.

**Admin: manage products, affiliates, sales and payouts without code changes**: see §7.

## 3. Attribution model

| Rule | Value |
|---|---|
| Model | **Last eligible click wins**, per product |
| Window | `program_settings.attribution_window_days`, default **30 days** (Admin → Settings) |
| Eligible click | At click time, the affiliate is active, is promoting that product, and the product is not a sample |
| Visitor identity | First-party cookie `nl_vid`: a random value with no personal data, `HttpOnly; Secure; SameSite=Lax`. It is set by the server, not by JavaScript. |
| Fallback | The click ID is added to the sales page URL as `?nlc=<uuid>` and sent at checkout, so attribution survives browsers that drop cookies. Click IDs are unguessable UUIDs. |
| Cross-product | A click for product A never credits a purchase of product B |
| Self-referral | No commission when the buyer's email matches the affiliate's account email. The sale is still fulfilled. |
| Suspended affiliate | Their links still redirect customers, but no click or sale earns a commission |
| Bots | Crawlers, link-preview bots (Facebook, Slack, WhatsApp and others), prefetches and HEAD requests are redirected but never recorded |
| Duplicates | A repeat click from the same browser on the same affiliate and product within 24 hours is stored as not unique. It still updates "last click". |
| Abuse | No more than 60 recorded clicks per hashed IP address per 10 minutes. IP addresses are stored only as a keyed hash. |
| Trust | The browser sends only the product slug and, optionally, the click ID. The server resolves the affiliate and the commission rate from the database and stores them in `checkout_sessions` before the customer pays. Editing a URL or a request body cannot change who is credited or how much they earn. |

## 4. Money flow and commission accounting

All amounts are stored as integers in minor units (cents); percentages are stored in basis points (5000 = 50%).

```
customer pays $97.00 ──► Stripe (Nexus Luma's account balance)
                          │
webhook checkout.session.completed (signature verified)
                          ▼
orders: amount 9700, tax 0, Stripe fee (from the balance transaction), net
commissions: basis 9700 × rate snapshot 50.00% = 4850, status PENDING, hold_until = now + 30 days
commission_ledger: +4850 "commission"
```

- **Basis.** The commission is calculated on what the customer paid for the product, excluding tax and after any discount. For example, $97 at 50% gives **$48.50**.
- **Snapshot.** The rate is copied into `checkout_sessions` when checkout starts and into `commissions` when payment is confirmed. A database trigger prevents rate, basis or ownership from ever being edited. Changing a product's commission later has no effect on existing commissions.
- **Lifecycle.**

  | Status | Meaning |
  |---|---|
  | `pending` | Inside the holding period, default 30 days, configurable |
  | `approved` | The hourly job approves it once the holding period ends and the order is still paid. With "Require manual review" switched on, an admin approves it. |
  | `scheduled` | Included in a payout that is in progress |
  | `paid` | The payout was sent, with a Stripe transfer ID or a recorded payment reference |
  | `reversed` | The sale was fully refunded or charged back |

- **Refunds.** Stripe reports the cumulative refunded amount. The commission is reduced in proportion to the share of the payment kept (`floor(original × kept ÷ total)`), and a full refund reverses it. Replayed or out-of-order refund events produce the same result.
- **Disputes.** An open dispute puts the commission on hold and pauses the customer's download access. A won dispute releases both. A lost dispute is a chargeback: access is revoked and the commission is reversed.
- **Ledger.** `commission_ledger` is append-only. A trigger blocks updates and deletes; only the `payout_id` settlement link can change. A commission that is refunded after it was paid creates a negative entry, which is deducted from the affiliate's next payout. A negative balance carries forward.

## 5. Payouts

Commission accounting is separate from moving money. **Stripe Checkout does not split funds.** Every sale lands in Nexus Luma's Stripe balance, and payouts are paid from that balance.

| Method | How it works | When it is marked paid |
|---|---|---|
| **Stripe Connect Express** (`STRIPE_CONNECT_ENABLED=true`) | The affiliate completes Stripe's hosted onboarding (identity and bank details stay with Stripe). An admin runs payouts, and the server creates one Stripe Transfer per payout with the idempotency key `payout:<id>`. Stripe then deposits the money to the affiliate's bank on its normal schedule, usually 2–7 days; it is not instant. | Immediately after Stripe accepts the transfer |
| **Manual** (for example PayPal) | The affiliate enters a payout email. An admin runs payouts, which creates a payout in "processing", sends the money outside the app, then clicks **Mark paid** and enters the reference. | Only once a reference is recorded (enforced by a database CHECK) |

Safety rules:

- Only one payout per affiliate can be in progress at a time (unique index), so parallel payout runs cannot pay the same balance twice. This is tested with 5 concurrent runs against real Postgres.
- Payouts include only approved balances that meet `payout_minimum_cents` (default $25.00). Pending commissions are never paid.
- A failed transfer, for example because the Stripe balance is too low, marks the payout `failed`, returns the entries to the affiliate's balance, alerts the admins, and can be retried.
- A cancelled manual payout also returns the balance.
- A Stripe `transfer.reversed` event raises a critical alert for manual follow-up.

**Cost.** Stripe Connect Express charges per active connected account and per payout; check Stripe's current Connect pricing. Manual payouts have no platform fee, but each payment must be sent by hand.

## 6. Data model

These are the tables the brief asked for, and where each one lives:

| Requested | Table(s) |
|---|---|
| users / profiles | `auth.users`, `profiles` (role: affiliate / admin / customer) |
| affiliates | `affiliates` (`public_id`, status, payout method, Connect account) |
| affiliate_product_selections / affiliate_links | `affiliate_products`: one row per affiliate and product, holding `referral_url`, `selected_at` and `removed_at`. The tracking link is deterministic (`/go/<slug>?ref=<public_id>`), so it is stored with the selection rather than in a separate table. |
| referral_clicks | `referral_clicks` |
| referral_attributions | `orders.affiliate_id`, `orders.click_id` and `orders.attribution_note` (for example `self_referral`). The legacy `referral_attributions` table is unused. |
| checkout_sessions | `checkout_sessions`: the server-side snapshot of price, rate, affiliate and click, plus the idempotency key |
| orders / payments | `orders`: Stripe session, PaymentIntent, charge, fee, net, tax, discount, refunds and dispute fields |
| commissions | `commissions` (snapshot, status) and `commission_ledger` (append-only journal) |
| payouts / payout_items | `payouts`, `payout_items` |
| download_entitlements | `download_entitlements` (token hash, limits, expiry, revocation) and `download_events` |
| webhook_events | `webhook_events`, unique on (provider, event id) |
| audit_logs | `audit_logs`, written by database triggers and by the server |
| (settings) | `program_settings`: attribution window, holding period, product limit, payout minimum, review mode |

Multi-row financial operations run inside database functions, so each runs in one transaction:

- `select_affiliate_product`, `record_referral_click` and `resolve_referral`
- `record_commission`, `adjust_commission`, `hold_commission` and `release_commission_hold`
- `approve_due_commissions` and `approve_commission`
- `create_payout`, `complete_payout` and `fail_payout`

All of them are executable by the service role only. Reporting uses `affiliate_dashboard_stats` (each affiliate sees only their own data), plus `admin_metrics`, `admin_affiliate_summary` and `admin_payout_balances` (admin only).

## 7. What the admin can do without code

| Area | Where |
|---|---|
| Products: title, descriptions, price, commission (% or fixed), images, sales page, Stripe Price ID, R2 files (upload or register an existing object key), activate or archive | Admin → Products → Add/Edit, then Publish (server-side checks) |
| Program rules: attribution window, holding period, two-product limit, payout minimum, manual review | Admin → Settings → Affiliate program rules |
| Affiliates: search, view selected products, clicks, sales, earnings and payout status; approve, suspend (with reason), reactivate | Admin → Affiliates |
| Sales: search by order ID, Stripe ID, affiliate ID, product or email; fees, tax, refunds, disputes, delivery status, Stripe link | Admin → Orders |
| Commissions: approve early, or reverse with a reason | Admin → Commissions |
| Payouts: balances, run all or one, mark manual payouts paid, cancel, history | Admin → Payouts |
| Finance: gross, discounts, tax, Stripe fees, refunds, chargebacks, commissions, net revenue, Stripe available and pending balance | Admin → Overview / Analytics |
| Operations: alerts, integration tests, audit log | Admin → System Health / Integrations / Audit Logs |

## 8. Security summary

- **Row-level security on every table.** Affiliates can read only their own selections, commissions, ledger entries, payouts and notifications. They cannot read raw clicks, orders, customers or checkout sessions, and cannot write any financial table. Server-only functions refuse affiliates. All of this is verified against real Postgres by `npm run test:db`.
- **Server-side authorization.** Admin endpoints verify the Supabase session on the server and check the admin role there. Hiding navigation is not relied on.
- **Webhooks.** Stripe signatures are verified on the raw body, with a 5-minute tolerance for replays. Events are idempotent through `webhook_events`, and orders, entitlements and commissions are unique per order.
- **Downloads.** Files are delivered only through signed R2 URLs that expire in minutes. Access requires the emailed token (256-bit, stored only as a hash), or the Stripe session ID within 24 hours of purchase, or a signed-in linked customer. An order ID alone never grants access.
- **Secrets.** Secrets exist only in server environment variables. The production bundle was scanned for key names and server-only code: none found.
- **CSRF and rate limits.** Requests that change state must come from the site's own origin. Checkout, downloads, recovery, selection and payout settings are rate limited.
