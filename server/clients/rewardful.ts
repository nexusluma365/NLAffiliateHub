// Rewardful REST API v1 client — only documented endpoints are used:
//   GET/POST /affiliates, GET /affiliates/:id, GET /affiliates/:id/sso,
//   GET /campaigns, GET /campaigns/:id, GET /commissions, GET /payouts
// Auth: HTTP Basic with the API Secret as username and an empty password.
// Rate limit: ~45 requests / 30 s -> we retry 429 and 5xx with backoff.
import { ProviderError } from '../errors';
import type { Logger } from '../logger';

export const REWARDFUL_API_BASE = 'https://api.getrewardful.com/v1';

export interface RewardfulLink {
  id: string;
  url: string;
  token: string;
  visitors?: number;
  leads?: number;
  conversions?: number;
}

export interface RewardfulAffiliate {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  state: 'active' | 'disabled' | 'suspicious' | string;
  paypal_email?: string | null;
  wise_email?: string | null;
  campaign?: { id: string; name?: string } | null;
  links?: RewardfulLink[];
  visitors?: number;
  leads?: number;
  conversions?: number;
}

export interface RewardfulCampaign {
  id: string;
  name: string;
  url: string;
  reward_type: 'percent' | 'amount' | string;
  commission_percent?: number | string | null;
  commission_amount_cents?: number | null;
  commission_amount_currency?: string | null;
  days_until_commissions_are_due?: number | null;
  minimum_payout_cents?: number | null;
}

export interface RewardfulCommission {
  id: string;
  amount: number; // cents
  currency: string;
  state: 'pending' | 'due' | 'paid' | 'voided' | string;
  due_at?: string | null;
  paid_at?: string | null;
  voided_at?: string | null;
  created_at?: string;
  updated_at?: string;
  campaign?: { id: string } | null;
  sale?: RewardfulSale | null;
}

export interface RewardfulReferral {
  id: string;
  stripe_customer_id?: string | null;
  affiliate?: { id: string } | null;
}

export interface RewardfulSale {
  id: string;
  affiliate?: { id: string } | null;
  referral?: RewardfulReferral | null;
  [k: string]: unknown;
}

export interface RewardfulPayout {
  id: string;
  state: 'pending' | 'due' | 'processing' | 'paid' | string;
  paid_at?: string | null;
  affiliate?: { id: string } | null;
  commissions?: RewardfulCommission[];
}

interface Page<T> {
  data: T[];
  pagination?: { next_page?: number | null; current_page?: number; total_pages?: number };
}

type FetchLike = typeof fetch;

export interface RewardfulClientOptions {
  apiSecret: string;
  fetchImpl?: FetchLike;
  logger?: Logger;
  maxRetries?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export class RewardfulClient {
  private fetchImpl: FetchLike;
  private auth: string;
  private maxRetries: number;
  private timeoutMs: number;
  private sleep: (ms: number) => Promise<void>;

  constructor(private opts: RewardfulClientOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.auth = 'Basic ' + Buffer.from(`${opts.apiSecret}:`).toString('base64');
    this.maxRetries = opts.maxRetries ?? 2;
    this.timeoutMs = opts.timeoutMs ?? 10_000;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  private async request<T>(method: 'GET' | 'POST' | 'PUT', path: string, params?: Record<string, string | string[] | number | undefined>): Promise<T> {
    const url = new URL(REWARDFUL_API_BASE + path);
    let body: string | undefined;
    const form = new URLSearchParams();
    for (const [k, v] of Object.entries(params ?? {})) {
      if (v === undefined || v === '') continue;
      const values = Array.isArray(v) ? v : [String(v)];
      for (const item of values) (method === 'GET' ? url.searchParams : form).append(Array.isArray(v) ? `${k}[]` : k, item);
    }
    if (method !== 'GET') body = form.toString();

    for (let attempt = 0; ; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      let res: Response;
      try {
        res = await this.fetchImpl(url.toString(), {
          method,
          headers: {
            Authorization: this.auth,
            Accept: 'application/json',
            ...(body !== undefined ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
          },
          body,
          signal: controller.signal,
        });
      } catch (err) {
        clearTimeout(timer);
        if (attempt < this.maxRetries) {
          await this.sleep(500 * 2 ** attempt);
          continue;
        }
        throw new ProviderError('rewardful', null, `network error: ${(err as Error).message}`, true);
      }
      clearTimeout(timer);
      if (res.ok) return (await res.json()) as T;

      const retryable = res.status === 429 || res.status >= 500;
      if (retryable && attempt < this.maxRetries) {
        const retryAfter = Number(res.headers.get('retry-after'));
        await this.sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 750 * 2 ** attempt);
        continue;
      }
      let detail = '';
      try {
        const j = (await res.json()) as { error?: string; details?: unknown };
        detail = j.error ?? JSON.stringify(j.details ?? j);
      } catch {
        /* ignore */
      }
      this.opts.logger?.warn('rewardful request failed', { method, path, status: res.status, detail });
      throw new ProviderError('rewardful', res.status, `${method} ${path} -> ${res.status} ${detail}`.trim(), retryable);
    }
  }

  async findAffiliateByEmail(email: string): Promise<RewardfulAffiliate | null> {
    const page = await this.request<Page<RewardfulAffiliate>>('GET', '/affiliates', { email, expand: ['links'] });
    return page.data?.find((a) => a.email?.toLowerCase() === email.toLowerCase()) ?? null;
  }

  createAffiliate(input: { first_name: string; last_name: string; email: string; campaign_id?: string }): Promise<RewardfulAffiliate> {
    return this.request<RewardfulAffiliate>('POST', '/affiliates', input);
  }

  getAffiliate(id: string): Promise<RewardfulAffiliate> {
    return this.request<RewardfulAffiliate>('GET', `/affiliates/${encodeURIComponent(id)}`, { expand: ['links'] });
  }

  /** One-time magic link into the hosted affiliate portal. Valid ~1 minute; redirect, never embed. */
  async getSsoUrl(id: string): Promise<string> {
    const res = await this.request<{ sso?: { url: string }; url?: string }>('GET', `/affiliates/${encodeURIComponent(id)}/sso`);
    const url = res.sso?.url ?? res.url;
    if (!url) throw new ProviderError('rewardful', 200, 'SSO response did not include a URL', false);
    return url;
  }

  async listCampaigns(): Promise<RewardfulCampaign[]> {
    const page = await this.request<Page<RewardfulCampaign>>('GET', '/campaigns', { limit: 100 });
    return page.data ?? [];
  }

  getCampaign(id: string): Promise<RewardfulCampaign> {
    return this.request<RewardfulCampaign>('GET', `/campaigns/${encodeURIComponent(id)}`);
  }

  listCommissions(params: { affiliate_id?: string; page?: number; limit?: number }): Promise<Page<RewardfulCommission>> {
    return this.request('GET', '/commissions', { ...params, limit: params.limit ?? 100, expand: ['sale'] });
  }

  listPayouts(params: { state?: string; page?: number; limit?: number }): Promise<Page<RewardfulPayout>> {
    return this.request('GET', '/payouts', { ...params, limit: params.limit ?? 100, expand: ['commissions'] });
  }

  /** Iterate every page of a paginated list (bounded to protect the rate limit). */
  async *paginate<T>(fetchPage: (page: number) => Promise<Page<T>>, maxPages = 50): AsyncGenerator<T> {
    let page = 1;
    while (page <= maxPages) {
      const res = await fetchPage(page);
      for (const item of res.data ?? []) yield item;
      const next = res.pagination?.next_page;
      if (!next) return;
      page = next;
    }
  }
}

/** Constant-time HMAC-SHA256 (hex) verification of the X-Rewardful-Signature header. */
export async function verifyRewardfulSignature(rawBody: string, signature: string | null, secret: string): Promise<boolean> {
  if (!signature) return false;
  const { createHmac, timingSafeEqual } = await import('node:crypto');
  const expected = createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature.trim().toLowerCase(), 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function splitName(fullName: string): { first_name: string; last_name: string } {
  const parts = fullName.trim().split(/\s+/);
  const first = parts.shift() || 'Affiliate';
  return { first_name: first, last_name: parts.join(' ') || '-' };
}
