import type { Config } from '@netlify/functions';
import { contactSchema } from '../../shared/schemas';
import { escapeHtml } from '../../server/clients/email';
import { badRequest, tooManyRequests } from '../../server/errors';
import { assertSameOrigin, clientKey, handler, json, readJson } from '../../server/http';
import { runtime } from '../../server/runtime';

export default handler(['POST'], async (req, { log }) => {
  const { deps, env } = runtime();
  assertSameOrigin(req, env.APP_BASE_URL);
  if (!(await deps.repo.rateLimit(`contact:${clientKey(req)}`, 5, 3600))) throw tooManyRequests();
  const parsed = contactSchema.safeParse(await readJson(req));
  if (!parsed.success) throw badRequest('Please complete all fields.');
  const { name, email, message } = parsed.data;
  await deps.repo.saveContactMessage({ name, email, message });
  try {
    await deps.mailer.send({
      to: env.SUPPORT_EMAIL,
      replyTo: email,
      subject: `Contact form: ${name}`,
      text: `${name} <${email}>\n\n${message}`,
      html: `<p><strong>${escapeHtml(name)}</strong> &lt;${escapeHtml(email)}&gt;</p><p>${escapeHtml(message).replace(/\n/g, '<br>')}</p>`,
    });
  } catch (err) {
    log.error('contact email failed (message saved)', { err });
  }
  return json({ ok: true });
});

export const config: Config = { path: '/api/contact' };
