# Nexus Luma Affiliate Marketplace: handoff guide

This guide covers what the platform does, what you still need to set up, how to prove it works end to end, and what is left before launch. Provider-specific details are in [INTEGRATIONS.md](INTEGRATIONS.md). The design work is described in [PHASE2.md](PHASE2.md).

**Terms used in this guide**
- **Pending**: a commission that has been earned but is still inside the refund window.
- **Approved**: the commission is due and can be paid.
- **Scheduled**: a payout is processing.
- **Paid**: Rewardful has confirmed the payout.
- **Reversed**: the commission was cancelled by a refund, chargeback or void.

---

## 1. Status at a glance

Nothing in this project has been run against a live Stripe, Rewardful, Supabase, R2 or Resend account yet. "Implemented" means the code exists and passes automated tests that use stand-ins for those services. It does **not** mean the feature has been verified against the real services.

| Area | Implemented | Needs credentials | Needs external approval | Needs live testing | Blocked or unsupported |
|---|---|---|---|---|---|
| Admin product workflow: create, files, Stripe price, Rewardful campaign, license, publish checks | ✅ | Supabase, Stripe, Rewardful, R2 | — | ✅ | Price/commission changes on a live product are locked. To change them, unpublish, edit and republish. Every change is audited. There is no full version history. |
| Registering an existing R2 file, or uploading a new one | ✅ | R2 | — | ✅ (the CORS rule for browser uploads) | Uploaded files are not scanned for malware |
| Affiliate signup, email verification, approval (automatic or by an admin) | ✅ | Supabase | Supabase sends the verification email. Custom SMTP is recommended (§3.1). | ✅ | — |
| Rewardful account creation for each affiliate, without duplicates | ✅ | Rewardful | — | ✅ | — |
| Tracked link for every product, created automatically (`?via=<token>`) | ✅ | Rewardful | — | ✅ | Rewardful counts visits per affiliate link, not per product |
| Checkout: server-side price, referral passed to Stripe | ✅ | Stripe, Rewardful | Stripe account activation for live mode | ✅ | — |
| Orders, download access, refunds, disputes; duplicate webhooks ignored | ✅ | Stripe | — | ✅ | — |
| "Sale detected — commission verification pending" shown as soon as Stripe confirms payment | ✅ | Stripe, Rewardful | — | ✅ (`Rewardful.affiliate` on your sales pages) | — |
| Commission shown once Rewardful confirms it; status updates live | ✅ | Supabase (Realtime), Rewardful | — | ✅ | Neither provider guarantees how fast confirmation arrives |
| Hourly reconciliation for missed webhooks | ✅ | Rewardful | — | ✅ (Netlify scheduled functions) | — |
| Affiliate dashboard: totals, chart, filters, notifications, per-product sales | ✅ | Supabase | — | ✅ | — |
| Emails: purchase, refund, welcome, approval, commission earned/reversed/paid, admin alerts | ✅ | Resend | Domain DNS verification in Resend | ✅ | — |
| Payouts | ✅ Overview page; Paid is shown only after Rewardful confirms the payout | Rewardful | PayPal or Wise payouts enabled on your Rewardful plan | ✅ | **The app never sends money itself.** You approve each payout batch in Rewardful. |
| Integrations Setup Center with Test Connection buttons | ✅ | — | — | ✅ | The Netlify check reads the site's own settings; it does not call Netlify's API |
| System Health monitor (alerts, emails, auto-resolve) | ✅ | Supabase, Resend | — | ✅ | — |
| Security (row-level access rules, admin checks on the server, webhook signatures, audit log) | ✅ | Supabase | — | ✅ (`npm run test:db` against your project) | — |
| Legal pages (`/terms`, `/privacy`, `/affiliate-agreement`, `/refund-policy`) | Template text | — | **Review by counsel** | — | — |

---

## 2. How a sale flows through the system

1. **Admin publishes a product.** Admin → Products → Add Product takes you through each step. Publishing is blocked until every check passes: license, file in R2, sales page on a tracked domain, a matching Stripe price, and a Rewardful campaign that pays the advertised commission.
2. **An affiliate clicks "Promote This Product".** If they aren't signed up, they go to signup and their chosen product is remembered. Once approved, they get the sales page URL plus `?via=<their token>`, with a Copy button in the promotion center.
3. **A customer opens the link.** `rw.js` runs on every page and Rewardful sets its referral cookie. The cookie persists as the customer browses the site.
4. **The customer clicks Buy.** The server builds the Stripe Checkout session from the database price and attaches the Rewardful referral (`client_reference_id`). It also stores `Rewardful.affiliate.id` as a hint, which is not trusted for payment.
5. **Stripe confirms payment** (signed webhook). The server:
   - records the order;
   - grants download access;
   - emails the customer their download link;
   - records the sale and amount against the affiliate named by the hint, labelled as unverified. The affiliate immediately sees **"Sale detected — commission verification pending"**, live and with a notification.
6. **Rewardful confirms** (signed webhook, or the hourly sync as a backup):
   - `referral.converted` confirms the affiliate. If it names a different affiliate than the hint, Rewardful's answer wins.
   - `commission.created` stores the exact amount and currency in cents. The affiliate sees **"Commission earned — pending approval"** and gets an email.
7. **Lifecycle.** Rewardful moves the commission from pending to due, and the dashboard shows it as **Approved**. You authorize the payout batch in Rewardful. Rewardful then reports it paid, and the dashboard shows **Paid**. A refund or chargeback shows as **Reversed**. Each change appears live and notifies the affiliate exactly once.
8. **Monitoring.** Failures raise alerts in Admin → System Health. Critical alerts are also emailed to `ADMIN_ALERT_EMAILS`.

---

## 3. Setup (one time)

Use **test mode** for every provider until the acceptance test in §5 passes.

### 3.1 Supabase
1. Create a project. Copy the URL, the anon key and the service-role key (Project Settings → API).
2. Apply the migrations in order: `supabase db push`, or paste each file from `supabase/migrations/` into the SQL editor.
   - `20261208000000_init.sql`
   - `20261208100000_phase2_marketplace_and_site_content.sql`
   - `20261209000000_phase3_live_commissions_alerts.sql`
   - `20261209100000_initial_categories.sql`
   - `20261209110000_order_stripe_customer_correlation.sql`
3. In Auth → Providers → Email, turn on **Confirm email**.
4. In Auth → URL Configuration:
   - Set the Site URL to your `APP_BASE_URL`.
   - Add the redirect URLs `https://<site>/affiliate/login` and `https://<site>/affiliate/reset-password`.
5. **Verification emails:** Supabase's built-in email has a low send limit. Before launch, set Auth → SMTP Settings to Resend's SMTP server (`smtp.resend.com`, port 465, user `resend`, password = a Resend API key). Your verification emails then come from your verified domain.
6. In Database → Publications, confirm that `supabase_realtime` lists `referral_attributions`, `commission_snapshots`, `affiliate_notifications` and `system_alerts`. The phase 3 migration adds them.
7. Development only: you can load `supabase/seed.sql` for sample listings. Before launch, remove them with `delete from products where is_sample;`.

### 3.2 Stripe
1. Developers → API keys: copy the **test** secret key into `STRIPE_SECRET_KEY`.
2. Developers → Webhooks → Add endpoint: `https://<site>/api/webhooks/stripe`. Select these events:
   - `checkout.session.completed`
   - `checkout.session.async_payment_succeeded`
   - `checkout.session.async_payment_failed`
   - `checkout.session.expired`
   - `charge.refunded`
   - `charge.dispute.created`
   - `charge.dispute.closed`

   Copy the signing secret into `STRIPE_WEBHOOK_SECRET`.
3. Optionally, create a Product and a one-time Price for each listing and paste the `price_…` ID into the product's Stripe step. The amount must match the listing price exactly; publishing checks this.

### 3.3 Rewardful
1. Settings → Stripe: connect the **same** Stripe account. Without this, Rewardful never sees your sales.
2. Company settings: the public tracking key `65777b` is configured for the site build. Keep the **API Secret** in `REWARDFUL_API_SECRET` (server-side only).
3. Create campaigns whose commission matches your listings. A $97 product paying 50% needs a 50% campaign. Put the default campaign's ID in `REWARDFUL_DEFAULT_CAMPAIGN_ID`. Each affiliate belongs to one campaign, so the simplest setup is one campaign for the whole program.
4. Set the refund-window / "days until commissions are due" to match your refund policy. This is what holds commissions in **Pending**.
5. Webhooks → add `https://<site>/api/webhooks/rewardful`. Select these events:
   - `referral.converted`
   - `commission.created`, `commission.updated`, `commission.paid`, `commission.voided`
   - `payout.updated`, `payout.due`, `payout.paid`
   - `affiliate.updated`

   Copy the signing secret into `REWARDFUL_WEBHOOK_SECRET`.
6. Set `REWARDFUL_TRACKED_HOSTS` to the hostname(s) of your sales pages, for example `nexusluma.com`. External sales pages must load `rw.js` and start checkout through `POST /api/checkout`. Otherwise they are refused at publish time.
7. Payouts: enable PayPal mass payouts or Wise in Rewardful, depending on what your plan includes. Affiliates add their payout details in the Rewardful portal, which the dashboard opens through single sign-on.

### 3.4 Cloudflare R2
1. Create two buckets:
   - **private**, for deliverables and license documents. Never give it public access.
   - **public**, for images and promo resources. Give it a custom domain or `r2.dev` URL, and use that URL as `R2_PUBLIC_BASE_URL`.
2. Create an API token with Object Read & Write, limited to these two buckets.
3. Add the CORS rule from INTEGRATIONS.md to both buckets so admin uploads from the browser work.
4. If any paid files are currently in a public bucket, follow [R2_MIGRATION.md](R2_MIGRATION.md).

### 3.5 Resend
1. Domains → Add your sending domain, for example `mail.nexusluma.com`. Add the DNS records Resend shows and wait for **Verified**.
2. Create an API key and put it in `RESEND_API_KEY`. A full-access key also lets the Integrations page confirm that the domain is verified.
3. Set `EMAIL_FROM` (for example `Nexus Luma <orders@mail.nexusluma.com>`), `SUPPORT_EMAIL` and, optionally, `ADMIN_ALERT_EMAILS`.

### 3.6 Netlify
1. Connect the repository. The build command and functions come from `netlify.toml`.
2. In Site configuration → Environment variables, add every variable from `.env.example` with scope **All**.
   - `VITE_*` variables are built into the browser bundle, so **redeploy** after changing them.
   - `APP_BASE_URL` must be your exact `https://` origin.
3. Deploy. Then check that Functions lists `rewardful-sync-scheduled` and `health-check-scheduled` as scheduled functions.
4. Create the first administrator: sign up on the site, verify the email, then run

   `SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… ADMIN_EMAILS=you@… npm run provision-admin`.
5. Open **Admin → Integrations** and click **Test connection** on every provider until all six show **Connected**.

---

## 4. Admin guide

| Task | Where |
|---|---|
| Add a product | Admin → Add Product (9 steps). Save the draft early; files can be added only after the first save. |
| Connect an existing R2 file | Product → Files → **Register an existing file**: enter the object key from the private bucket |
| Set the Stripe price | Product → Pricing: price, plus an optional Stripe Price ID (must match exactly) |
| Set the commission | Product → Commission: pick the Rewardful campaign. Publishing checks that the campaign pays the advertised rate. |
| Publish or unpublish | Product → Review → Publish (the checks run on the server). Unpublish to make changes. |
| Approve affiliates | Admin → Affiliates → Approve. This creates their Rewardful identity, issues their links and emails them. |
| See sales and commissions | Admin → Orders, Admin → Commissions, Admin → Analytics |
| Pay affiliates | Admin → Payouts shows what is due, then **Open Rewardful payouts** to approve the batch. The status changes to Paid automatically once Rewardful confirms. |
| Promotional resources | Product → Promotion step: headline, captions, email templates, approved claims, promo images |
| Watch for problems | Admin → System Health. Critical alerts are also emailed. |
| Check configuration | Admin → Integrations |
| Site copy and program policy text | Admin → Settings |

---

## 5. End-to-end acceptance test

Run this on the deployed site in **test mode** with real provider test accounts. Mark each check Pass or Fail with the date.

**Setup:** a Rewardful campaign at **50%**, mapped to the product.

**Admin**
1. Create the product "Acceptance Test Product" at **$97.00** using the 50% campaign.
2. Upload the deliverable to R2, or register an existing file.
3. Upload the license document and mark it verified.
4. Publish. Expected: every check passes and the product appears in /marketplace.

**Affiliate** (in a private window)
5. Click **Promote This Product**, sign up, and verify the email. Expected: you land in that product's promotion center with a link ending in `?via=<token>`.
6. Copy the link.

**Customer** (in another private window, so the affiliate's own session doesn't interfere)
7. Open the copied link and click Buy. Pay with card `4242 4242 4242 4242`.
8. Expected: the success page shows the order as paid, and the purchase email arrives through Resend.
9. Open the download link. Expected: the file downloads through a temporary signed link.

**System**, with the affiliate dashboard left open and **not refreshed**
10. Within moments of payment, the dashboard shows **"Sale detected — commission verification pending"** with a $97.00 sale, and the bell shows a new notification.
11. When Rewardful's webhook arrives (timing is up to Rewardful), the dashboard shows **"Commission earned — pending approval"** for **$48.50**, and the affiliate gets an email.

    The amount always comes from Rewardful. If your campaign calculates commission on a different base (for example after Stripe fees or tax), record what Rewardful reports. Don't change the database to match $48.50.
12. Admin → Orders shows the order. Admin → Commissions shows the commission. Admin → System Health has no open alerts for it.

**Refund**
13. In Stripe, fully refund the payment.
14. Expected:
    - the order shows `refunded` and download access ends;
    - the customer receives a refund email;
    - Rewardful voids the commission, and the dashboard shows **Reversed** live, with a reversal email;
    - there is still exactly one order, one access record and one commission row in Supabase (Table editor);
    - resending the same webhook from Stripe changes nothing.

---

## 6. Test report

| Suite | What it covers | Type | Result (this delivery) |
|---|---|---|---|
| `npm test` (Vitest, 89 tests) | Registration, duplicate accounts, approval, Rewardful account creation, product selection, unique links, checkout, payment, correct affiliate and product attribution, commission amount and status, "sale detected", notifications and emails exactly once, refunds and reversals, duplicate webhooks, provider failures, reconciliation, download authorization, publish checks, health alerts, integration status, registering existing R2 files | **Stand-ins for providers** (they follow each provider's documentation) | 89 passed |
| `npm run test:db` | Migrations and seed on real PostgreSQL. Access-rule isolation (affiliates, customers, admin), triggers, alert functions, the notification read function, the rule that a hinted affiliate can never be marked confirmed, and the Realtime publication | Real PostgreSQL with Supabase stand-ins | See the delivery note |
| `npm run typecheck`, `npm run build` | Browser and server type safety, production bundle, prerendered pages | Static | Passed |
| `npm run test:ui` | Layout at 375/768/1024/1440px on 22 pages | Browser, sample data | From phase 2 |
| Demo walkthrough (`npm run dev:demo`) | New pages: Overview totals and chart, live sale entries, bell, commission filters, promotion-center sales, profile email setting, admin Payouts, Integrations and System Health | Browser, demo backend | No console errors; no horizontal overflow at 375px |
| Live provider tests | The §5 acceptance test | **Real test-mode accounts** | **Not run yet: needs credentials** |

Realtime updates are pushed by Supabase and can only be checked against a real project (§5, step 10). The demo also refreshes every 60 seconds as a fallback.

---

## 7. Production launch checklist

- [ ] All six providers show **Connected** in Admin → Integrations (with live keys).
- [ ] §5 acceptance test passed in test mode, then repeated once in live mode with a real low-value purchase that you refund.
- [ ] Stripe and Rewardful webhooks recreated for **live mode**, and the live signing secrets set.
- [ ] Rewardful refund window matches the published refund policy.
- [ ] Resend domain verified; Supabase Auth set to use Resend SMTP.
- [ ] No paid files in public buckets ([R2_MIGRATION.md](R2_MIGRATION.md)).
- [ ] Sample listings removed: `delete from products where is_sample;`
- [ ] Legal pages reviewed by counsel; program text filled in under Admin → Settings.
- [ ] `ADMIN_ALERT_EMAILS` set; System Health has no open critical alerts.
- [ ] Both scheduled functions ran in the last hour (the Integrations page shows when they last ran).
- [ ] A second administrator account exists (so you can't be locked out).
- [ ] Sitemap submitted in Google Search Console.
