# Nexus Luma — deployment handoff (updated)

## What is packaged
The complete existing application, Netlify functions, database migrations, affiliate and customer flows, R2 delivery, Stripe Checkout, Rewardful tracking, Resend emails, and the new safe deployment preflight (`npm run preflight`). Existing code and assets were preserved.

## IMPORTANT: uploading the ZIP and setting Netlify variables is NOT sufficient by itself
Netlify cannot create your Supabase schema, configure Stripe/Rewardful webhooks, verify Resend DNS, create R2 buckets, provision admin permissions, or approve payment processing. Those provider-side steps are unavoidable. The legal pages still contain explicit draft placeholders and require your business review before selling.

## Launch sequence
1. Create your Supabase project and apply ALL SQL files under `supabase/migrations` in filename order. Configure Auth email verification, redirect URLs, and Realtime publication. See `docs/HANDOFF.md`.
2. Create private and public R2 buckets; configure R2 API credentials, browser upload CORS, and migrate paid ZIP files into the **private** bucket.
3. Configure Stripe and Rewardful using the SAME Stripe merchant account. In Rewardful verify actual campaign commission percentages for every product. Rewardful allows only one campaign membership per affiliate; different product commission tiers require a verified supported strategy.
4. Verify Resend sending domain and configure Supabase Auth SMTP as needed.
5. Configure Netlify build command `npm run build`, publish `dist`, functions `netlify/functions` (already set in `netlify.toml`). Add the variables listed in `.env.example` to the proper Netlify scopes. `VITE_` values are exposed to the browser; never put secrets there.
6. Configure webhook URLs: `https://YOUR-DOMAIN/api/webhooks/stripe` and `https://YOUR-DOMAIN/api/webhooks/rewardful`, including their actual signing secrets. Configure Netlify custom domain and Rewardful tracked hosts.
7. Provision admin via `npm run provision-admin` after the admin Auth account exists, then create real licensed products, register R2 objects, configure Stripe prices and Rewardful campaign, and publish.
8. Run `npm ci`, `npm run typecheck`, `npm test`, `npm run build`, and `npm run preflight` with env configured. Run `npm run test:db` against a safe test database.
9. Run an actual **test-mode** affiliate signup → link → sale → Stripe webhook → Rewardful confirmation → dashboard → email → R2 download → refund → reversal. Do not assume mocks prove provider compatibility.
10. Replace legal placeholders and complete refund, privacy, affiliate, and licensing policies before accepting real orders.

## Rewardful integration
The existing `index.html` loads the official `rw.js` script with public identifier `65777b` from the Netlify build setting. The existing checkout service passes a nonblank Rewardful referral UUID as Stripe `client_reference_id` and uses `customer_creation: 'always'` for one-time payments. This matches the server-side checkout instructions shown in the Rewardful setup screenshot. It still needs an actual provider test.

## Verification status
Automated dependency installation timed out in the audit environment, so build/test execution **has not been certified**. This package should be treated as a deploy candidate requiring the tests above, not as a verified live production deployment. No secrets are included.
