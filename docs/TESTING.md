# Test report (deliverable G)

Every test below falls into one of these types:

| Type | Meaning |
|---|---|
| **Automated, real** | Runs against the real thing: real PostgreSQL, the real Stripe signing library, a real Chrome browser, the real TypeScript compiler and Vite build. |
| **Automated, simulated** | The real application code runs, but Stripe, Supabase, R2 and Resend are replaced by in-memory stand-ins (`tests/helpers.ts`) that follow each provider's documented API. These tests prove the logic. They do **not** prove the live integrations. |
| **Live, not yet run** | Needs your real accounts. This is the acceptance test in [HANDOFF.md §8](HANDOFF.md#8-acceptance-test-live-services-stripe-test-mode). |

No live Stripe, Supabase project, R2 bucket, Resend domain or Netlify site was available, so **no live integration test has been run**. Nothing below should be read as one.

## How to run the tests

```bash
npm ci
npm run typecheck   # browser and server TypeScript (strict)
npm test            # 136 Vitest tests
npm run test:db     # every migration + RLS/ledger/concurrency tests on a throwaway local PostgreSQL 15+
npm run build       # production build + prerendered SEO heads
VITE_SUPABASE_URL=http://supabase.test VITE_SUPABASE_ANON_KEY=test npx vite build && CHROME_PATH=… npm run test:ui
npm run preflight   # with your production env loaded: checks variables without printing secrets
```

## Results (this delivery)

| Suite | Type | Result |
|---|---|---|
| Dependency install (`npm ci` in a clean copy) | Automated, real | Passed; see the delivery note |
| `npm run typecheck` (browser + server, `strict`, `noUnusedLocals`/`noUnusedParameters`) | Automated, real | **Passed**, 0 errors |
| Linting | — | No ESLint configuration exists in the project. TypeScript strict mode plus the unused-code checks act as the static gate. ESLint was not added, to avoid introducing new tooling. |
| `npm test` (10 files, **136 tests**) | Automated, simulated | **136 / 136 passed** |
| `npm run test:embed`: embed script in real Chrome on a simulated external sales domain (13 checks) | Automated, real browser | **Passed** |
| `npm run test:db`: all 6 migrations on a fresh PostgreSQL, then `rls_test.sql`, `ledger_test.sql`, `external_test.sql` and the concurrency script | Automated, **real PostgreSQL** | **Passed**: all RLS tests, all ledger tests, all concurrency tests |
| `npm run build` (Vite production bundle + prerendered heads) | Automated, real | **Passed** |
| Bundle secret scan: `dist/assets` searched for service-role, Stripe, R2 and Resend key names, `sk_` / `whsec_` values, and server-only function names | Automated, real | **Passed**: none found |
| `npm run test:ui`: 30 routes × 375/768/1024/1440 px in real Chrome with fixture data | Automated, real browser, fixture data | **Passed**: no horizontal overflow, no console errors |
| `npm run test:product-flow`: one-page Add product in real Chrome: validation, slug already taken, both uploads with progress, publish, payment-link screen, refused publish and retry (no duplicate product, no re-upload), storage failure and retry, 390 px layout | Automated, real browser, simulated backend | **Passed** |
| Live acceptance test (HANDOFF §8) | Live | **Not run: needs your credentials** |

## Required scenarios and where they are covered

### Test A: affiliate registration

| Check | Covered by | Type |
|---|---|---|
| Signup validation, email normalisation, weak passwords, terms | `affiliate.test.ts` | Simulated |
| Duplicate email detected (Supabase's empty-identities response) | `affiliate.test.ts` | Simulated |
| No activation before email verification | `affiliate.test.ts` | Simulated |
| Profile and affiliate rows created atomically by the signup trigger | `rls_test.sql` §1 | Real Postgres |
| Permanent, unique `NL-AF-######` IDs | `ledger_test.sql` §1, `affiliate.test.ts` | Real Postgres + simulated |
| Idempotent onboarding (no duplicate account or email) | `affiliate.test.ts` | Simulated |
| Approval mode; suspend with reason; rejected/suspended accounts blocked | `affiliate.test.ts` | Simulated |
| Product chosen before signup survives verification | `affiliate.test.ts` | Simulated |
| Open-redirect protection after login | `affiliate.test.ts` | Simulated |
| Real verification email, login, logout, password reset | HANDOFF §8 A | **Live: not run** |

### Test B: product selection

| Check | Covered by | Type |
|---|---|---|
| Two products give two distinct `/go/<slug>?ref=NL-AF-…` links | `affiliate.test.ts`, `journeys.test.ts` | Simulated |
| Third product rejected with a clear message | `affiliate.test.ts`, `ledger_test.sql` §2 | Simulated + real Postgres |
| Limit enforced by the database even for direct inserts | `ledger_test.sql` §2 | Real Postgres |
| **5 parallel selections → exactly 2 active** | `scripts/test-db.sh` | **Real Postgres, concurrent** |
| Atomic replace; removed selection and its history kept | `affiliate.test.ts`, `ledger_test.sql` §2 | Simulated + real Postgres |
| Affiliates cannot write selections directly | `ledger_test.sql` §6 | Real Postgres |

### Test C: referral

| Check | Covered by | Type |
|---|---|---|
| Click recorded; HttpOnly/Secure/SameSite cookie set; redirect to the correct sales page; UTM parameters kept | `referral.test.ts` | Simulated (real handler code) |
| Unique vs repeat clicks; IP stored only as a hash | `referral.test.ts`, `ledger_test.sql` §3 | Simulated + real Postgres |
| Bots, link previews, prefetch and HEAD requests not recorded | `referral.test.ts` | Simulated |
| Invalid or unknown links: no dead ends | `referral.test.ts` | Simulated |
| Redirect still works when the database is down | `referral.test.ts` | Simulated |
| Server-side attribution through the cookie or the click-ID fallback | `referral.test.ts`, `ledger_test.sql` §3 | Simulated + real Postgres |
| Last click wins; 30-day window; no cross-product credit | `referral.test.ts`, `ledger_test.sql` §3 | Simulated + real Postgres |
| Client-supplied price, commission or affiliate ignored | `referral.test.ts`, `catalog.test.ts` | Simulated |
| Double submit gives one checkout and one Stripe session | `referral.test.ts` | Simulated |
| Real Stripe Checkout page opens | HANDOFF §8 C | **Live: not run** |

### Test D: successful purchase

| Check | Covered by | Type |
|---|---|---|
| Exactly one order, one entitlement, one ledger entry | `ledger.test.ts`, `journeys.test.ts` | Simulated |
| $97 × 50% = **$48.50** pending; commission excludes tax | `ledger.test.ts` | Simulated |
| Rate snapshot immune to later product edits | `ledger.test.ts`, `ledger_test.sql` §4 | Simulated + real Postgres |
| Stripe fee recorded; admin revenue breakdown | `ledger.test.ts`, `ledger_test.sql` §7 | Simulated + real Postgres |
| Download from the thank-you page and from the emailed link, through a signed URL | `ledger.test.ts`, `orders.test.ts`, `journeys.test.ts` | Simulated |
| Purchase and commission emails sent once | `ledger.test.ts` | Simulated |
| Self-referral and suspended affiliate earn nothing | `ledger.test.ts` | Simulated |
| Real payment, real email delivery, real R2 download | HANDOFF §8 D | **Live: not run** |

### Test E: failed or cancelled payment

| Check | Covered by | Type |
|---|---|---|
| Delayed payment not fulfilled until confirmed; async failure gives no commission or download | `ledger.test.ts` | Simulated |
| Expired/cancelled checkout and declined card: no order, commission or download | `ledger.test.ts` | Simulated |
| Thank-you page alone never grants access | `ledger.test.ts` | Simulated |

### Test F: refund

| Check | Covered by | Type |
|---|---|---|
| Full refund: reversed, access revoked, ledger nets to zero, replay is a no-op | `ledger.test.ts`, `ledger_test.sql` §4 | Simulated + real Postgres |
| Partial refund: proportional reduction, access kept | `ledger.test.ts`, `ledger_test.sql` §4 | Simulated + real Postgres |
| Refund arriving **before** the purchase event: order recovered first | `ledger.test.ts` | Simulated |
| Refund after payout: negative balance deducted from the next payout | `ledger.test.ts`, `ledger_test.sql` §5 | Simulated + real Postgres |
| Dispute: hold → won releases / lost charges back | `ledger.test.ts`, `ledger_test.sql` §5 | Simulated + real Postgres |
| Real Stripe refund and webhook | HANDOFF §8 F | **Live: not run** |

### Payouts

| Check | Covered by | Type |
|---|---|---|
| 30-day hold, then approval (job is idempotent and notifies once); manual review mode | `ledger.test.ts`, `ledger_test.sql` §5 | Simulated + real Postgres |
| Stripe Connect: onboarding required; one transfer with idempotency key; no double pay on re-run | `ledger.test.ts` | Simulated |
| Failed transfer releases the balance, alerts, and can be retried | `ledger.test.ts`, `ledger_test.sql` §5 | Simulated + real Postgres |
| Manual payout: requires a reference; cancel returns the balance | `ledger.test.ts`, `ledger_test.sql` §5 | Simulated + real Postgres |
| Minimum respected; pending never paid; negative balance never paid | `ledger.test.ts`, `ledger_test.sql` §5 | Simulated + real Postgres |
| **5 parallel payout runs → exactly 1 payout** | `scripts/test-db.sh` | **Real Postgres, concurrent** |
| Real Connect onboarding and transfer | HANDOFF §8 payout | **Live: not run** |

### Test G: security

| Check | Covered by | Type |
|---|---|---|
| Affiliate A cannot see B's commissions, ledger, payouts, clicks or stats | `ledger_test.sql` §6, `rls_test.sql` §3 | Real Postgres |
| Affiliates cannot insert or update commissions, change rates or payout routing, or call server functions | `ledger_test.sql` §6 | Real Postgres |
| Ledger and commission snapshots immutable | `ledger_test.sql` §4 | Real Postgres |
| Customer cannot download unpaid or unknown orders; order ID alone never works | `journeys.test.ts`, `orders.test.ts` | Simulated |
| Ordinary user refused by the admin check | `journeys.test.ts` | Simulated |
| Forged, tampered and old (replayed) webhooks rejected | `journeys.test.ts` | **Real Stripe library** |
| Replayed events never duplicate commissions | `journeys.test.ts`, `ledger.test.ts` | Simulated |
| Concurrent selections cannot bypass the limit | `scripts/test-db.sh` | Real Postgres |

### Test H: deployment

| Check | Covered by | Type |
|---|---|---|
| Clean install, typecheck, unit tests, real-Postgres tests, production build, bundle secret scan, responsive UI | Above | Real |
| Netlify function routing (`/go/*`, `/api/*`) and scheduled functions | HANDOFF §7 | **Live: not run** (requires a Netlify deploy) |

### External sales pages, Buy Now, thank-you delivery (`tests/external.test.ts`, `supabase/tests/external_test.sql`)

| Check | Type |
|---|---|
| Only exact, approved https hosts are used for redirects (no open redirects, no `host.evil.io` tricks) | Simulated |
| Click ids must carry a valid HMAC signature; forged or unsigned ids give no credit | Simulated |
| Affiliate link → external sales page keeps a signed click id; Buy Now charges the database price, ignores price/commission in the URL, and credits the affiliate | Simulated |
| The permanent Pay URL credits the affiliate through the first-party cookie even without the script, creates a fresh session per buyer, and picks up price changes | Simulated |
| Embed script: plain pasted Pay URL links get the signed code; attribution persists across pages; other domains untouched; late-added buttons wired; invalid codes ignored; thank-you box renders text only, strips the token from the address bar and survives a refresh | Real browser |
| Double Buy Now press reuses one Stripe session; bots never create sessions; drafts go to a safe "unavailable" page | Simulated |
| Returning from Stripe **before** the webhook fulfils once, records the $48.50 commission, sends the buyer to the approved thank-you page with an access token; the late webhook and a refresh change nothing | Simulated |
| Access tokens expire after 24 hours, can't be guessed, and can't unlock other orders; unpaid sessions never get a token | Simulated |
| Publish blocks unapproved sales or thank-you domains | Simulated |
| Automatic Connect payouts: only after the holding period, once, only when the available balance covers them, and the on/off switch is respected | Simulated |
| Connect `payout.paid` webhook marks "deposited to bank" exactly once; `account.updated` disables a restricted account | Simulated |
| https-only thank-you URLs; affiliates and anonymous visitors can't read or add approved domains or read delivery tokens | Real Postgres |

## Known limitations

- Supabase Realtime delivery can only be observed against a real project. Dashboards also refresh every 30 seconds and whenever the tab regains focus.
- Rewardful's former per-affiliate visitor counts are replaced by first-party click counts. Historical Rewardful data is not imported.
- Uploaded files are not virus-scanned. Only admins can upload.
- The legal pages contain bracketed placeholders for counsel to complete.
