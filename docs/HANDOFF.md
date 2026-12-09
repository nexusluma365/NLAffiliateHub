# Nexus Luma Affiliate Hub: setup and launch guide

This guide takes you from the ZIP file to a live site. How the system works is described in [AFFILIATE_SYSTEM.md](AFFILIATE_SYSTEM.md), and what has been tested is in [TESTING.md](TESTING.md).

**Status.** The code, database, tests and production build are complete. Nothing has yet been run against your real Supabase, Stripe, Cloudflare R2, Resend or Netlify accounts, because no credentials were available. Do the test-mode acceptance test in §8 before taking real orders.

---

## 1. What you need

- Accounts with Supabase, Stripe, Cloudflare (R2), Resend and Netlify, plus the domain the site will run on.
- Node.js 22 on your computer (20 works but is deprecated by Supabase). You need it only for the one-time admin script and, optionally, the Supabase CLI.

## 2. Environment variables (deliverable B)

Copy `.env.example`. Every variable is explained there. Where each value comes from:

| Variable(s) | Where to get it |
|---|---|
| `APP_BASE_URL` | Your final site address, e.g. `https://affiliates.nexusluma.com`. Affiliate links are built from it. |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (+ the `VITE_` copies) | Supabase → Project Settings → API |
| `STRIPE_SECRET_KEY` | Stripe → Developers → API keys (start with `sk_test_…`) |
| `STRIPE_WEBHOOK_SECRET` | Stripe → Developers → Webhooks → your endpoint → Signing secret (§4) |
| `STRIPE_CONNECT_ENABLED`, `STRIPE_CONNECT_COUNTRY` | Set to `true` after enabling Connect (§4.4) |
| `STRIPE_AUTOMATIC_TAX` | Set to `true` only after setting up Stripe Tax (§4.5) |
| `R2_*` | Cloudflare → R2 (§5) |
| `RESEND_API_KEY`, `EMAIL_FROM`, `SUPPORT_EMAIL` (+ `VITE_SUPPORT_EMAIL`) | resend.com (§6) |
| `TRACKING_HASH_SECRET` | Any random value: `openssl rand -hex 32` |
| `AFFILIATE_AUTO_APPROVE` | `true` (instant access) or `false` (you approve each affiliate) |
| `ADMIN_ALERT_EMAILS` | Where critical alerts go. Defaults to `SUPPORT_EMAIL`. |

`VITE_` values are built into the browser code, so they are public. Never put a secret in a `VITE_` variable. After changing a `VITE_` variable, redeploy.

## 3. Database: Supabase (deliverable C)

1. Create a Supabase project. For best latency, pick a region close to your Netlify functions (US East by default).
2. **Apply the migrations in filename order.** Use either the Supabase CLI or the SQL editor:
   - **Supabase CLI:** `supabase link --project-ref <ref>`, then `supabase db push`.
   - **SQL editor:** paste each file from `supabase/migrations/`, in order, and run it:
     1. `20261208000000_init.sql`
     2. `20261208100000_phase2_marketplace_and_site_content.sql`
     3. `20261209000000_phase3_live_commissions_alerts.sql`
     4. `20261209100000_initial_categories.sql`
     5. `20261209110000_order_stripe_customer_correlation.sql`
     6. `20261210000000_first_party_affiliate_ledger.sql`: the affiliate tracking, ledger and payouts migration
     7. `20261211000000_external_sales_pages.sql`: external sales pages and approved domains
     8. `20261212000000_account_settings_hardening.sql`: syncs verified email changes to profiles and locks terms-acceptance dates

   If an earlier version of this project is already deployed, apply only the files you have not applied yet. Migration 6 is additive: existing affiliates get an `NL-AF-…` ID, and existing data is kept.
3. **Auth → Providers → Email:** turn on **Confirm email**.
4. **Auth → URL Configuration:** set the Site URL to `APP_BASE_URL`. Add these redirect URLs:
   - `https://<site>/affiliate/login`
   - `https://<site>/affiliate/reset-password`
   - `https://<site>/admin/login`
5. **Auth → SMTP Settings** (already set in `supabase/config.toml` and pushed with `supabase config push`; it reads `RESEND_API_KEY` from the environment): Supabase's built-in email has a very low hourly limit. Use Resend's SMTP:

   | Setting | Value |
   |---|---|
   | Host | `smtp.resend.com` |
   | Port | `465` |
   | User | `resend` |
   | Password | a Resend API key |
   | Sender | your verified domain |
6. **Auth → Sessions** (optional): JWT expiry of 1 hour is the default. The app refreshes sessions automatically.
7. **Database → Publications → `supabase_realtime`:** confirm it includes `commissions`, `payouts`, `affiliate_products`, `affiliate_notifications` and `system_alerts`. The migrations add them. They keep dashboards updating live.
8. **Do not load `supabase/seed.sql` in production.** It contains labelled sample listings for development only. If you loaded it, remove them with `delete from products where is_sample;`.
9. **Create your first administrator.**
   1. Sign up on the deployed site with your email and verify it.
   2. Run on your computer:
      `SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… ADMIN_EMAILS=you@yourdomain.com npm run provision-admin`
   3. Sign out and back in. **Admin** appears in the menu.
   4. Create a second admin account as a backup.

## 4. Payments: Stripe (deliverable D)

### 4.1 API keys
Developers → API keys. Use **test** keys (`sk_test_…`) until §8 passes, then switch to live keys and repeat §4.2 in live mode.

### 4.2 Webhook endpoint
Developers → Webhooks → **Add endpoint**.

- **URL:** `https://<site>/api/webhooks/stripe`
- **Events:**
  - `checkout.session.completed`
  - `checkout.session.async_payment_succeeded`
  - `checkout.session.async_payment_failed`
  - `checkout.session.expired`
  - `payment_intent.payment_failed`
  - `charge.refunded`
  - `charge.dispute.created`
  - `charge.dispute.closed`
  - `transfer.reversed`
- **Signing secret:** copy it into `STRIPE_WEBHOOK_SECRET`.

Test-mode and live-mode endpoints have different secrets.

### 4.3 Products, prices and checkout
You do not need to create anything in Stripe. Checkout charges the price set in Admin → Products, which is the one canonical configuration per product.

Optionally, you can create a Stripe Product with a one-time Price and paste its `price_…` ID into the product's **Sales Page & Checkout** step. The amount must match the listing exactly; publishing and checkout both verify this. Promotion codes are disabled, so affiliates cannot discount their own sales.

### 4.4 Affiliate payouts: Stripe Connect

**Payment model.** Nexus Luma is the only seller and the merchant of record.

- Customers pay Nexus Luma through Stripe Checkout. The Checkout Session has no `transfer_data`, `on_behalf_of` or application fee.
- Affiliates are commission recipients only. They never take card payments and cannot create products: product writes are admin-only, enforced in the database by RLS.
- Commissions are paid later with **separate transfers** (`POST /v1/transfers`) from the Nexus Luma balance to each affiliate's connected account.

**Why Accounts v1, not v2.** Stripe's Accounts v2 API (`/v2/core/accounts`) is not in the installed SDK (`stripe` 17.x), and Stripe's examples for it use a `…preview` API version. Stripe also says to use Accounts v1 to sign connected accounts to the **recipient service agreement**, which cross-border affiliates need.

The code therefore uses Accounts v1 end to end and does not mix v1 and v2 account APIs:

- **Accounts:** `accounts.create` with `controller` properties. These are the v1 equivalent of v2's `dashboard: "express"` and `responsibilities`:
  - `stripe_dashboard.type=express`
  - `fees.payer=application`
  - `losses.payments=application`
  - `requirement_collection=stripe`
  - `capabilities.transfers` only
- **Onboarding:** `accountLinks.create` (`account_onboarding`), which is Stripe-hosted.
- **Express dashboard:** `accounts.createLoginLink`.

Affiliates whose bank account is in another country than `STRIPE_CONNECT_COUNTRY` are created with `tos_acceptance.service_agreement=recipient`. That agreement allows transfers only, which is all an affiliate needs.

**Dashboard setup (do this once in test mode, then again in live mode):**
1. Go to **Connect → Get started**.
   - Choose **Platform** (you pay out to others) and **Express** accounts. Do not choose "Marketplace sellers take payments".
   - When asked who pays Stripe fees and who is liable for losses, choose **the platform**.
2. Open **Connect → Settings**, then go through these sections:
   - **Branding:** platform name *Nexus Luma*, icon, brand colour, and support email `support@nexusluma.com`. These appear on the hosted onboarding.
   - **Onboarding options → Countries:** enable the countries in the affiliate country picker (see `src/pages/dashboard/PayoutSections.tsx`), or at least the ones you expect.
   - **Cross-border payouts:** enable them if affiliates outside the US will use Stripe. US platforms only; this uses the recipient agreement.
   - **Express dashboard:** leave it on, so affiliates can manage their bank details.
   - **Payout schedule** for connected accounts: daily automatic is fine.
3. Create the webhook endpoint for connected accounts. This was **already created in test mode** (`we_1Ukmg9…`) and its secret is already in Netlify.
   - In **Developers → Webhooks → Add endpoint**, choose **Events on Connected accounts**.
   - URL: `https://<site>/api/webhooks/stripe-connect`
   - Events: `account.updated`, `account.application.deauthorized`, `payout.paid`, `payout.failed`
   - Put its signing secret in `STRIPE_CONNECT_WEBHOOK_SECRET`.
4. Set `STRIPE_CONNECT_ENABLED=true` in Netlify and redeploy.
5. Check it works. Create a test affiliate, then open **Account Settings → Payout account → Set up Stripe payouts**. Complete the hosted onboarding with Stripe's test data:
   - SSN `000-00-0000`
   - phone code `000-000`
   - routing number `110000000`, account number `000123456789`

   The affiliate then shows **Connected and enabled**.

**How a commission flows:**
1. A sale is paid.
2. The `checkout.session.completed` webhook (signature-verified and processed once per event id) creates the order. In the same step, it grants download access, emails the buyer a download link, and records the commission as **pending**.
3. After the hold period (Admin → Settings, default 30 days), the commission becomes **approved**. The ledger job runs hourly.
4. The automatic payout job sends one transfer per affiliate once the approved balance reaches the minimum. Before sending, it checks that:
   - the affiliate's `transfers` capability is active;
   - Nexus Luma's **available** balance covers the amount.

   Each transfer uses the idempotency key `payout:<id>`, so a retry can never pay twice.
5. The Connect webhook marks the payout "deposited to bank" when Stripe pays the affiliate out.

**Refunds, failures and duplicates:**

| Situation | What happens |
|---|---|
| Refund (`charge.refunded`) | The commission is reduced proportionally, or reversed. A full refund revokes download access. If the commission was already transferred, the ledger goes negative and the amount is deducted from the affiliate's next payout. |
| Dispute | The commission is held while the dispute is open. A won dispute releases it; a lost one reverses it. |
| Async or failed payment (`checkout.session.async_payment_failed`, `payment_intent.payment_failed`, `checkout.session.expired`) | No order, access or commission is ever created. |
| Failed transfer (Stripe rejects it) | The payout is marked failed, its commissions return to the payable balance, and an admin alert is raised. |
| `transfer.reversed` (you reversed a transfer in the Dashboard) | A critical admin alert is raised. The ledger keeps the payout as paid, so nothing is re-sent automatically. Settle it manually. |
| Account disconnected (`account.application.deauthorized`) | Transfers stop. The commission stays payable, and the affiliate is told to reconnect. |
| Duplicate or replayed webhook | Ignored. Both endpoints record each event id once in `webhook_events`. |

Transfers come from your Stripe **available** balance. Card payments become available after Stripe's payout delay, so a payout can wait a day or two after a commission is approved.

Without Connect, affiliates enter a PayPal (or other) payout email. You pay them yourself, then click **Mark paid** in Admin → Payouts and enter the reference. Stripe Connect charges per active account and per payout; see Stripe's pricing page.

### 4.5 Sales tax (optional)
To collect US sales tax or VAT:

1. Set up **Stripe Tax**: add your registrations and set a product tax code for digital goods.
2. Set `STRIPE_AUTOMATIC_TAX=true`.

Customers then enter their address at checkout. Tax is recorded separately and excluded from commissions and from net revenue. Get tax advice on where you must register.

## 5. Digital delivery: Cloudflare R2 (deliverable E)

1. Use or create two buckets:
   - **Private** (`R2_PRIVATE_BUCKET`): paid product files. Turn **public access OFF**. Customers receive signed links that expire after `DOWNLOAD_URL_TTL_SECONDS` (default 5 minutes). A new link is generated each time they click Download.
   - **Public** (`R2_PUBLIC_BUCKET`): product images and promo resources. Connect a custom domain or the r2.dev URL, and use that URL as `R2_PUBLIC_BASE_URL`.
2. **R2 → Manage API tokens → Create token:** Object Read & Write, limited to these two buckets. Copy the Account ID, Access Key ID and Secret.
3. **CORS** (both buckets, for uploads from the admin page):
   `[{"AllowedOrigins":["https://<site>"],"AllowedMethods":["PUT"],"AllowedHeaders":["content-type"],"MaxAgeSeconds":3600}]`
4. **Connect your existing product files.** For each product, open Admin → Products → Edit → **Images & Files** → *Register an existing file*, and enter the object key from the private bucket, e.g. `products/smart-credit/playbook.pdf`. The server checks the file exists with a HEAD request and records its size.
5. **If paid files are currently in a public bucket**, anyone with the URL can download them without paying. Move them to the private bucket and turn off public access; see [R2_MIGRATION.md](R2_MIGRATION.md). Publishing refuses deliverables that are not in the private bucket.

## 6. Email: Resend

1. Domains → add your sending domain, e.g. `mail.nexusluma.com`. Add the DNS records Resend shows, and wait until the domain shows **Verified**.
2. Create an API key and put it in `RESEND_API_KEY`. Set `EMAIL_FROM` to an address on the verified domain.

Emails the platform sends:

| Recipient | Emails |
|---|---|
| Customers | Purchase and download link, refund notice, recovered links |
| Affiliates | Welcome, approval, commission earned, reversed, payout sent |
| Admins | Critical alerts |

Affiliates can turn off commission emails in their profile.

## 7. Hosting: Netlify (deliverable F)

`netlify.toml` already contains the build settings:

| Setting | Value |
|---|---|
| Build command | `npm run build` |
| Publish directory | `dist` |
| Functions directory | `netlify/functions` (esbuild) |
| Edge functions directory | `netlify/edge-functions` |
| Node version | 22 (required by the Supabase client; Netlify Functions run on it too) |

Deploy steps:
1. **Add new site → Import from Git**, using your repository (recommended for redeploys). Alternatively, **Deploy manually**: unzip the package, run `npm ci && npm run build`, then `netlify deploy --prod`. Drag-and-drop of `dist` alone will **not** deploy the server functions.
2. Site configuration → **Environment variables**: add every variable from `.env.example` with scope **All**.
3. Trigger the deploy.
4. In **Functions**, confirm that `ledger-scheduled` and `health-check-scheduled` are listed as **scheduled** (hourly).
5. **Domain management:** add your domain and enable HTTPS. Make sure `APP_BASE_URL` matches it exactly, then redeploy.
6. Register the Stripe webhook on the final domain (§4.2).
7. Sign in as admin → **Admin → Integrations** → run **Test connection** on each service until all show **Connected**.
8. **Monitoring:** point an uptime monitor at `https://<site>/api/health`.
   - It returns 200 when the configuration and database are fine.
   - It returns 503 otherwise.
   - It reports `degraded` if the hourly job has not run for 3 hours.

   Critical problems are also emailed to `ADMIN_ALERT_EMAILS` and listed in Admin → System Health. Function logs are structured JSON with secrets redacted (Netlify → Logs → Functions).

Server routes:

| Route | Purpose |
|---|---|
| `/go/*` | Tracking redirect |
| `/api/checkout` | Start a Stripe Checkout Session |
| `/api/webhooks/stripe` | Stripe webhook |
| `/api/download`, `/api/order-status`, `/api/order/resend`, `/api/order/recover` | Customer order status and downloads |
| `/api/affiliate/*` | Affiliate onboarding, products and payout settings |
| `/api/admin/*` | Admin actions |
| `/api/health` | Health probe |
| `/sitemap.xml` | Sitemap |

The SPA fallback `/* → /index.html` applies only to paths with no function.

## 8. Acceptance test (live services, Stripe **test** mode)

Run this on the deployed site. Use three browser profiles (admin, affiliate, customer) so their cookies do not mix. Record Pass or Fail for each step.

**A. Affiliate registration**
1. Sign up as an affiliate.
2. Click the verification email link.
3. Log in. You should land on the dashboard and see your `NL-AF-…` ID.
4. Log out and log in again.
5. Use **Forgot password**, follow the email, set a new password, and log in with it.

**Admin product setup** (before B)
6. Create "Smart Credit DIY Playbook" at $97 with 50% commission:
   - Licensing step: *Mark as owned by Nexus Luma*.
   - Register the R2 file.
   - Publish.
7. Create a second product with a different commission, e.g. $1,027 at 30%, and publish it.

**B. Product selection**
8. As the affiliate, promote product 1, then product 2. Both links appear: `/go/<slug>?ref=NL-AF-…`.
9. Open a third product. Expected: "2 of 2" and a **Replace** picker. Promoting without choosing a product to replace is not possible.
10. Replace product 2 with product 3. Product 2 appears under *Previously promoted*.

**C. Referral**
11. In the customer profile, open the product 1 link. Expected:
    - the sales page loads;
    - the affiliate's dashboard shows the click within about 30 seconds, without a refresh.
12. Click **Get Instant Access**. Stripe Checkout shows $97.00.

**D. Successful purchase**
13. Pay with card `4242 4242 4242 4242`. Expected:
    - the thank-you page shows **Payment confirmed** and a **Download Product** button that downloads the file;
    - the purchase email arrives with a working link.
14. Check the records:
    - Admin → Orders shows exactly one order, with the Stripe fee and the affiliate ID;
    - Admin → Commissions shows $48.50 **pending**;
    - the affiliate dashboard shows the sale and a $48.50 pending commission live, plus an email;
    - Admin → Overview shows the gross sale, the fee and the net revenue.

**E. Failed or cancelled payment**
15. Start checkout and click back or cancel. The cancel page offers a return to the offer, and no order is created.
16. Pay with `4000 0000 0000 0002` (declined). Stripe shows the error, and no order, commission or download is created.

**F. Refund**
17. In Stripe, refund the payment from step 13. Expected:
    - the order shows **refunded**;
    - the download link stops working;
    - the commission shows **Reversed**;
    - the customer receives a refund email.
18. In Stripe → Webhooks, click **Resend** on the refund event. Nothing changes; there are still one order and one commission.

**Payout**
19. For speed, set the holding period to 0 days in Admin → Settings and make a new test purchase. Within the hour, or after the `ledger-scheduled` function runs, the commission becomes **approved**.
20. As the affiliate, set up payouts (Stripe Connect test onboarding, or a manual email).
21. In **Admin → Payouts → Run payouts**:
    - Connect: the payout shows **paid** with a `tr_…` transfer.
    - Manual: click **Mark paid** and enter a reference.

    The affiliate sees the payout in Sales & Earnings → Payout history. Set the holding period back to 30 days.

**G. Security spot checks**
22. While logged in as the affiliate, open `/admin`. Expected: *access denied*.
23. Send the webhook URL a POST with no signature. Expected: 400.
24. Open `/order/<order-id>/download` without a token. Expected: no access.

Then switch to live keys, re-register the webhook in live mode, make one real low-value purchase, and refund it.

## 8b. Admin access and product management

- **Shortcut:** press **⌘A** (Mac) or **Ctrl+A** (Windows/Linux) on any page, except while typing in a field. A signed-in admin goes straight to `/admin`. Anyone else lands on `/admin/login`.
- **Admin sign-in** (`/admin/login`) only accepts accounts whose `profiles.role` is `admin`. Other accounts are signed out with an error.
- **Add a product:** Admin → Products → *Add product*. Fill in the steps, then click *Publish*.
- **Remove a product:** Admin → Products → *Remove*, or *Remove product* in the editor.
  - A product with no history (no orders, checkouts, clicks or commissions) is deleted permanently.
  - A product with any history is **archived** instead. It is hidden from the marketplace and its Pay URL stops selling, but the ledger and buyers' downloads stay intact.

## 9. Remaining actions that need your own accounts (deliverable H)

- [ ] Create the Supabase project, apply the migrations (§3.2), and set the Auth settings, redirect URLs and SMTP (§3.3–3.5).
- [ ] Enter all environment variables in Netlify (§2, §7) and deploy.
- [ ] Point your domain's DNS at Netlify and set `APP_BASE_URL` to the final https origin.
- [ ] Add the Stripe webhook endpoint and copy its signing secret, first in test mode, then in live mode (§4.2).
- [ ] Optional: enable Stripe Connect (Express) and set `STRIPE_CONNECT_ENABLED=true` (§4.4). Optional: Stripe Tax (§4.5).
- [ ] Create the R2 API token, set CORS, register each product's private file, and make sure no paid file is in a public bucket (§5).
- [ ] Verify your Resend sending domain through DNS (§6).
- [ ] Sign up, then run `npm run provision-admin` for your admin account and a backup admin (§3.9).
- [ ] Create your real products in Admin → Products, mark them owned, and publish them.
- [ ] Review the legal pages with counsel, filling in the bracketed placeholders: privacy retention, payout schedule, refund policy.
- [ ] Run the §8 acceptance test in test mode, then one live purchase and refund.
- [ ] Add an uptime monitor for `/api/health`, and set `ADMIN_ALERT_EMAILS`.
- [ ] Cancel the Rewardful subscription. It is no longer used.
