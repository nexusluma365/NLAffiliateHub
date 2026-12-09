// Redirect safety: customers are only ever sent to the site itself or to hosts an admin approved.

/** Lower-case hostname of an https URL (http allowed only for localhost), or null if unsafe/invalid. */
export function safeHttpsHost(input: string | null | undefined): string | null {
  if (!input || typeof input !== 'string' || input.length > 2000) return null;
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return null;
  return url.hostname.toLowerCase();
}

/** True when the URL is https and its host is exactly one of the approved hosts. */
export function isApprovedUrl(input: string | null | undefined, approvedHosts: string[]): boolean {
  const host = safeHttpsHost(input);
  return Boolean(host && approvedHosts.includes(host));
}

/** Normalises an admin-entered domain ("https://www.Example.com/path" → "www.example.com"). */
export function normaliseDomain(input: string): string | null {
  const raw = input.trim().toLowerCase();
  const host = safeHttpsHost(raw.includes('://') ? raw : `https://${raw}`);
  if (!host || !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host)) return null;
  return host;
}
