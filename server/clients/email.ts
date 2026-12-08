// Transactional email through Resend's REST API (POST https://api.resend.com/emails).
import { ProviderError } from '../errors';

export interface Mailer {
  send(msg: { to: string; subject: string; html: string; text: string; replyTo?: string }): Promise<void>;
}

export class ResendMailer implements Mailer {
  constructor(private apiKey: string, private from: string, private fetchImpl: typeof fetch = fetch) {}

  async send(msg: { to: string; subject: string; html: string; text: string; replyTo?: string }) {
    const res = await this.fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: this.from,
        to: [msg.to],
        subject: msg.subject,
        html: msg.html,
        text: msg.text,
        ...(msg.replyTo ? { reply_to: msg.replyTo } : {}),
      }),
    });
    if (!res.ok) {
      throw new ProviderError('resend', res.status, `send failed: ${await res.text().catch(() => '')}`, res.status >= 500 || res.status === 429);
    }
  }
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export function purchaseEmail(input: { productName: string; downloadUrl: string; supportEmail: string }) {
  const name = escapeHtml(input.productName);
  return {
    subject: `Your purchase: ${input.productName}`,
    text: `Thank you for your purchase of ${input.productName}.\n\nDownload it here: ${input.downloadUrl}\n\nKeep this link private — it gives access to your purchase.\nQuestions? ${input.supportEmail}`,
    html: `<p>Thank you for your purchase of <strong>${name}</strong>.</p>
<p><a href="${escapeHtml(input.downloadUrl)}">Access your download</a></p>
<p>Keep this link private — it gives access to your purchase.</p>
<p>Questions? <a href="mailto:${escapeHtml(input.supportEmail)}">${escapeHtml(input.supportEmail)}</a></p>`,
  };
}

/** Plain, accessible transactional layout shared by every non-purchase email. */
export function basicEmail(input: { subject: string; heading: string; paragraphs: string[]; cta?: { label: string; url: string }; footer?: string }) {
  const text = [input.heading, '', ...input.paragraphs.flatMap((p) => [p, '']), ...(input.cta ? [`${input.cta.label}: ${input.cta.url}`, ''] : []), ...(input.footer ? [input.footer] : [])].join('\n').trim();
  const html = `<h2 style="font-family:Arial,sans-serif">${escapeHtml(input.heading)}</h2>
${input.paragraphs.map((p) => `<p style="font-family:Arial,sans-serif;line-height:1.5">${escapeHtml(p)}</p>`).join('\n')}
${input.cta ? `<p><a href="${escapeHtml(input.cta.url)}" style="font-family:Arial,sans-serif;font-weight:bold">${escapeHtml(input.cta.label)}</a></p>` : ''}
${input.footer ? `<p style="font-family:Arial,sans-serif;font-size:12px;color:#666">${escapeHtml(input.footer)}</p>` : ''}`;
  return { subject: input.subject, text, html };
}
