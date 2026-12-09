// Public site copy that administrators can override from Admin → Settings.
// Stored in platform_settings under keys "public.faq" and "public.program".
// Defaults describe ONLY behaviour implemented in the platform and avoid
// promising fees, rates, schedules or approval policies that are not configured.

export interface FaqItem {
  q: string;
  a: string;
}

export const DEFAULT_FAQ: FaqItem[] = [
  {
    q: 'What is Nexus Luma Affiliate Marketplace?',
    a: 'A curated catalog of digital products owned or licensed by Nexus Luma. Each product has its own sales page, checkout and delivery. Affiliates choose products, share their tracked links, and earn commission on qualifying sales.',
  },
  {
    q: 'Do I need to create my own digital products?',
    a: 'No. Nexus Luma sources, brands and sells the products. Affiliates never need to build a course, host files or run checkout — and never receive or resell product files.',
  },
  {
    q: 'Is there a cost to become an affiliate?',
    a: 'Program terms, including any fees, are set out in the Affiliate Agreement. Account registration on this site does not include a payment step.',
  },
  {
    q: 'How do I get my promotional links?',
    a: 'After your account is active, open a product and click Promote This Product. Your unique tracking link (for example /go/product-name?ref=NL-AF-001234) is created instantly and is ready to copy.',
  },
  {
    q: 'Can I promote multiple products?',
    a: 'You can promote up to two products at a time. Each product has its own tracking link, sales page and marketing materials. You can replace a product whenever you like — your past clicks, sales and commissions are kept.',
  },
  {
    q: 'How are sales tracked?',
    a: 'Every click on your link is recorded instantly. If that visitor buys the same product within 30 days, the sale is credited to you once Stripe confirms the payment (if they clicked several affiliates’ links, the most recent click counts).',
  },
  {
    q: 'How much commission can I earn?',
    a: 'Each product shows its own commission rate or fixed amount and an estimated gross commission per qualifying sale. Earnings depend on your audience and results; refunds and chargebacks reverse the related commission. No income is guaranteed.',
  },
  {
    q: 'When and how are commissions paid?',
    a: 'Commissions stay pending through the refund window, then become approved. Approved commissions are paid through the payout method you choose in your dashboard — bank deposit via Stripe or payment to your PayPal email. The payout schedule and minimum are described in the Affiliate Agreement. A commission is shown as paid only after the payment is sent.',
  },
  {
    q: 'Do I need a website or large following?',
    a: 'No specific audience size is required to apply. You will be asked for your primary promotional channel, and applications may be reviewed before approval.',
  },
  {
    q: 'Who handles customer purchases and product delivery?',
    a: 'Nexus Luma does. Customers pay through Stripe checkout and receive secure, time-limited download access after payment is confirmed. Customer support and refunds are handled by Nexus Luma.',
  },
];

export interface ProgramCopy {
  /** Short note shown under commission figures, e.g. "Commissions are approved after a 30-day refund window." */
  commission_note: string;
  /** Shown in the commissions payout section. */
  payout_note: string;
}

export const DEFAULT_PROGRAM: ProgramCopy = {
  commission_note: 'Final commissions are calculated by our affiliate platform and may be adjusted for refunds, chargebacks and program eligibility rules.',
  payout_note: 'Add a payout method in the affiliate portal. The payout schedule and minimum payout are described in the Affiliate Agreement.',
};

/** Merge admin overrides with defaults; invalid or blank overrides fall back safely. */
export function mergeFaq(override: unknown): FaqItem[] {
  if (!Array.isArray(override)) return DEFAULT_FAQ;
  return DEFAULT_FAQ.map((item, i) => {
    const o = override[i] as Partial<FaqItem> | undefined;
    return {
      q: typeof o?.q === 'string' && o.q.trim() ? o.q.trim() : item.q,
      a: typeof o?.a === 'string' && o.a.trim() ? o.a.trim() : item.a,
    };
  });
}

export function mergeProgram(override: unknown): ProgramCopy {
  const o = (override && typeof override === 'object' ? override : {}) as Partial<ProgramCopy>;
  return {
    commission_note: typeof o.commission_note === 'string' && o.commission_note.trim() ? o.commission_note.trim() : DEFAULT_PROGRAM.commission_note,
    payout_note: typeof o.payout_note === 'string' && o.payout_note.trim() ? o.payout_note.trim() : DEFAULT_PROGRAM.payout_note,
  };
}
