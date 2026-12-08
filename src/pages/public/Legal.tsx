// TEMPLATE LEGAL CONTENT — must be reviewed and completed by qualified counsel before launch.
// Bracketed values are placeholders the business must decide.
import type { ReactNode } from 'react';
import { Alert } from '../../components/ui';
import { useSeo } from '../../lib/seo';
import { STATIC_ROUTES } from '../../../shared/seo';

function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  const route = STATIC_ROUTES.find((r) => r.title === title);
  useSeo({ title, description: route?.description ?? title, path: route?.path });
  return (
    <article className="mx-auto max-w-3xl space-y-4 text-[15px] leading-7 text-white/80">
      <p className="eyebrow">Legal</p>
      <h1 className="display text-4xl sm:text-5xl">{title}</h1>
      <Alert kind="warning">Draft template. This page must be reviewed by legal counsel and completed before the marketplace accepts real customers or affiliates.</Alert>
      {children}
    </article>
  );
}

const H = ({ children }: { children: ReactNode }) => <h2 className="pt-4 text-xl font-semibold tracking-tight text-white">{children}</h2>;

export function Terms() {
  return (
    <LegalPage title="Terms and Conditions">
      <p>These terms govern use of the Nexus Luma website operated by Nexus Luma LLC (“Nexus Luma”, “we”).</p>
      <H>Digital products</H>
      <p>Products are licensed to purchasers for personal use under the terms stated on each sales page. Purchases do not transfer resale or redistribution rights.</p>
      <H>Accounts</H>
      <p>You are responsible for your credentials and for activity under your account. We may suspend accounts that violate these terms.</p>
      <H>Payments</H>
      <p>Payments are processed by Stripe. Prices are shown in the listed currency at checkout.</p>
      <H>Limitation of liability</H>
      <p>[To be completed by counsel.]</p>
      <H>Governing law</H>
      <p>[State / jurisdiction to be completed by counsel.]</p>
    </LegalPage>
  );
}

export function Privacy() {
  return (
    <LegalPage title="Privacy Policy">
      <H>What we collect</H>
      <p>Account details (name, email, promotional channel), purchase records, and referral tracking data. Card details are handled by Stripe and never stored by Nexus Luma.</p>
      <H>Service providers</H>
      <p>Supabase (accounts and data storage), Stripe (payments), Rewardful (affiliate referral tracking, which uses a first-party cookie to attribute visits from affiliate links), Cloudflare (file storage), Resend (transactional email), Netlify (hosting).</p>
      <H>Affiliates and customer data</H>
      <p>Affiliates see referral and commission totals; they do not receive customers’ names, emails or payment details.</p>
      <H>Your rights</H>
      <p>[Access, correction, deletion and regional rights — to be completed by counsel.] Contact us via the contact page.</p>
    </LegalPage>
  );
}

export function AffiliateAgreement() {
  return (
    <LegalPage title="Affiliate Program Agreement">
      <H>Enrollment</H>
      <p>Applications may be reviewed before approval. Nexus Luma may decline or end participation at its discretion.</p>
      <H>Tracking and attribution</H>
      <p>Referrals are tracked by Rewardful when a visitor arrives through your link and completes a purchase within the attribution window configured for your campaign [cookie duration]. Rewardful’s records are the basis for commission calculations.</p>
      <H>Commissions</H>
      <ul className="list-disc pl-5">
        <li>Commission rates are shown on each product and set by your campaign.</li>
        <li>Commissions stay <strong>pending</strong> for [N] days to cover the refund window, then become <strong>approved / due</strong>.</li>
        <li>Refunded or charged-back sales <strong>reverse</strong> the related commission.</li>
        <li>Self-referrals, coupon-site abuse, trademark bidding and misleading claims are prohibited and void commissions.</li>
      </ul>
      <H>Payouts</H>
      <p>Approved commissions are paid [monthly] by [PayPal / Wise] once your balance reaches the minimum payout of [amount]. You must add payout details in the affiliate portal. Commissions are only shown as paid after the payout provider confirms payment.</p>
      <H>Disclosure and claims</H>
      <p>You must clearly disclose your affiliate relationship (e.g., FTC Endorsement Guides) and use only the approved marketing claims provided for each product.</p>
      <H>Product files</H>
      <p>Affiliates do not receive, resell or distribute product files.</p>
    </LegalPage>
  );
}

export function RefundPolicy() {
  return (
    <LegalPage title="Refund Policy">
      <p>If you are not satisfied, request a refund within [N] days of purchase via the contact page with your order email.</p>
      <p>When a refund is issued, access to the product’s downloads ends. Partial refunds, where offered, do not end access.</p>
      <p>Refunds are returned to the original payment method through Stripe; timing depends on your bank.</p>
    </LegalPage>
  );
}
