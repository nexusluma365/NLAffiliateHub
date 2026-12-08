import { createClient } from '@supabase/supabase-js';
import { randomUUID, createHash } from 'node:crypto';
import { AppError, ProviderError, forbidden, unauthorized } from './errors';
import { createLogger, type Logger } from './logger';
import type { Repo, Profile } from './repo/types';
import type { AuthUser } from './services/affiliates';

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  });
}

/** Coarse client key for rate limiting (hashed so raw IPs are not stored). */
export function clientKey(req: Request): string {
  const ip = req.headers.get('x-nf-client-connection-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
  return createHash('sha256').update(ip).digest('hex').slice(0, 32);
}

/**
 * CSRF defence for browser-initiated state changes: require same-origin Origin header.
 * (Auth uses bearer tokens, not cookies, so this is belt-and-braces.)
 */
export function assertSameOrigin(req: Request, appBaseUrl: string) {
  const origin = req.headers.get('origin');
  if (!origin) return; // non-browser clients without Origin still need a valid bearer token where required
  let ok = false;
  try {
    ok = new URL(origin).origin === new URL(appBaseUrl).origin;
  } catch {
    ok = false;
  }
  if (!ok) throw forbidden('Cross-origin request rejected.');
}

export async function readJson(req: Request, maxBytes = 64_000): Promise<unknown> {
  const text = await req.text();
  if (text.length > maxBytes) throw new AppError(413, 'too_large', 'Request too large.');
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new AppError(400, 'bad_json', 'Malformed JSON.');
  }
}

export async function getAuthUser(req: Request, supabaseUrl: string, anonKey: string): Promise<AuthUser | null> {
  const header = req.headers.get('authorization');
  if (!header?.startsWith('Bearer ')) return null;
  const jwt = header.slice(7);
  const client = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.auth.getUser(jwt);
  if (error || !data.user) return null;
  return { id: data.user.id, email: data.user.email ?? '', emailConfirmed: Boolean(data.user.email_confirmed_at) };
}

export async function requireUser(req: Request, supabaseUrl: string, anonKey: string): Promise<AuthUser> {
  const user = await getAuthUser(req, supabaseUrl, anonKey);
  if (!user) throw unauthorized();
  return user;
}

export async function requireAdmin(repo: Repo, user: AuthUser): Promise<Profile> {
  const profile = await repo.getProfileByAuthUser(user.id);
  if (!profile || profile.role !== 'admin') throw forbidden();
  return profile;
}

type Handler = (req: Request, ctx: { log: Logger; requestId: string }) => Promise<Response>;

/** Uniform method check, error mapping (safe messages out, details to logs) and request logging. */
export function handler(methods: string[], fn: Handler) {
  return async (req: Request): Promise<Response> => {
    const requestId = randomUUID();
    const log = createLogger({ requestId, path: new URL(req.url).pathname });
    if (!methods.includes(req.method)) return json({ error: 'Method not allowed' }, 405, { Allow: methods.join(', ') });
    const started = Date.now();
    try {
      const res = await fn(req, { log, requestId });
      log.info('request', { method: req.method, status: res.status, ms: Date.now() - started });
      return res;
    } catch (err) {
      if (err instanceof AppError) {
        log.warn('request rejected', { status: err.status, code: err.code, details: err.details });
        return json({ error: err.publicMessage, code: err.code }, err.status);
      }
      if (err instanceof ProviderError) {
        log.error('provider failure', { provider: err.provider, httpStatus: err.httpStatus, err });
        return json({ error: 'A connected service is temporarily unavailable. Please try again shortly.', code: 'provider_unavailable', requestId }, 503);
      }
      log.error('unhandled error', { err });
      return json({ error: 'Something went wrong. Please try again.', code: 'internal', requestId }, 500);
    }
  };
}
