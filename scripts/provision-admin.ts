// Promotes existing, email-verified accounts to administrator.
// Usage: ADMIN_EMAILS="owner@nexusluma.com" npm run provision-admin
// The person must first create an account (any signup) and verify their email.
import { createClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const emails = (process.env.ADMIN_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);

if (!url || !key || emails.length === 0) {
  console.error('Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and ADMIN_EMAILS.');
  process.exit(1);
}

const db = createClient(url, key, { auth: { persistSession: false } });

for (const email of emails) {
  const { data, error } = await db.from('profiles').update({ role: 'admin' }).eq('email', email).select('id, email, role');
  if (error) console.error(`✗ ${email}: ${error.message}`);
  else if (!data?.length) console.error(`✗ ${email}: no account found — sign up and verify the email first`);
  else {
    await db.from('audit_logs').insert({ actor_user_id: null, action: 'admin.provisioned', resource_type: 'profiles', resource_id: data[0].id, metadata: { via: 'provision-admin script' } });
    console.log(`✓ ${email} is now an administrator`);
  }
}
