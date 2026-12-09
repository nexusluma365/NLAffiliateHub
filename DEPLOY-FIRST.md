# Read this before deploying

Uploading the site to Netlify and setting the variables is **not enough on its own**. Each provider also needs one-time setup that only you can do with your own accounts:

1. Create the Supabase schema.
2. Add the Stripe webhook.
3. Optionally, enable Stripe Connect for payouts.
4. Create the R2 token and move paid files into a private bucket.
5. Verify your Resend domain.
6. Create the first administrator.

Follow **[docs/HANDOFF.md](docs/HANDOFF.md)** from §1 to §9. Then run the test-mode acceptance test in §8 before accepting real payments.

Quick order:

1. `supabase/migrations/*.sql`: apply all of them, in filename order.
2. Set the Netlify environment variables from `.env.example`, then deploy. The build settings come from `netlify.toml` (Node 22).
3. Register the Stripe webhook at `https://<site>/api/webhooks/stripe`, with the events listed in HANDOFF §4.2.
4. Sign up on the site, then run `npm run provision-admin`.
5. Create and publish your products.
6. Go to Admin → Integrations and run **Test connection** for every service.
7. Run the acceptance test (HANDOFF §8).

Rewardful is **no longer used**. Tracking, commissions and payouts are now built into the platform, so you can cancel that subscription.
