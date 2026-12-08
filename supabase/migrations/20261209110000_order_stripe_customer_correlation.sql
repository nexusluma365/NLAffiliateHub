-- Keep the Stripe customer created for each Checkout Session on its order.
-- Rewardful's sale.referral.stripe_customer_id then identifies the exact purchase.
alter table public.orders
  add column stripe_customer_id text unique;
