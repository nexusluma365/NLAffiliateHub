#!/usr/bin/env node
/** Safe local preflight: never prints secret values. Run after setting env (e.g. `netlify env:list` or a filled .env). */
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
const required = ['APP_BASE_URL','SUPABASE_URL','SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY','VITE_SUPABASE_URL','VITE_SUPABASE_ANON_KEY','STRIPE_SECRET_KEY','STRIPE_WEBHOOK_SECRET','R2_ACCOUNT_ID','R2_PRIVATE_BUCKET','R2_PUBLIC_BUCKET','R2_PUBLIC_BASE_URL','VITE_R2_PUBLIC_BASE_URL','R2_ACCESS_KEY_ID','R2_SECRET_ACCESS_KEY','RESEND_API_KEY','EMAIL_FROM','SUPPORT_EMAIL'];
const issues=[]; const warnings=[];
const val=k=>process.env[k]?.trim()||'';
for(const key of required) if(!val(key)) issues.push(`Missing ${key}`);
for(const [key,prefixes] of [['STRIPE_SECRET_KEY',['sk_','rk_']],['STRIPE_WEBHOOK_SECRET',['whsec_']],['RESEND_API_KEY',['re_']]]) if(val(key)&&!prefixes.some(p=>val(key).startsWith(p))) issues.push(`${key} has unexpected format`);
for(const key of ['APP_BASE_URL','SUPABASE_URL','VITE_SUPABASE_URL','R2_PUBLIC_BASE_URL']) if(val(key)){try{const u=new URL(val(key));if(u.protocol!=='https:') issues.push(`${key} must be HTTPS`)}catch{issues.push(`${key} is not a valid URL`)}}
for(const key of ['STRIPE_AUTOMATIC_TAX','STRIPE_CONNECT_ENABLED','AFFILIATE_AUTO_APPROVE']) if(val(key)&&!['true','false'].includes(val(key))) issues.push(`${key} must be true or false`);
if(val('SUPABASE_URL')&&val('VITE_SUPABASE_URL')&&val('SUPABASE_URL')!==val('VITE_SUPABASE_URL')) issues.push('Supabase browser and server URLs differ');
if(val('SUPABASE_ANON_KEY')&&val('VITE_SUPABASE_ANON_KEY')&&val('SUPABASE_ANON_KEY')!==val('VITE_SUPABASE_ANON_KEY')) issues.push('Supabase browser and server anon keys differ');
if(val('R2_PUBLIC_BASE_URL')&&val('VITE_R2_PUBLIC_BASE_URL')&&val('R2_PUBLIC_BASE_URL')!==val('VITE_R2_PUBLIC_BASE_URL')) warnings.push('Public R2 URLs differ');
if(val('R2_PRIVATE_BUCKET')&&val('R2_PUBLIC_BUCKET')&&val('R2_PRIVATE_BUCKET')===val('R2_PUBLIC_BUCKET')) issues.push('Private and public R2 buckets must differ');
if(val('STRIPE_CONNECT_ENABLED')!=='true') warnings.push('STRIPE_CONNECT_ENABLED is not true: affiliates can only be paid manually (PayPal/bank) until Connect is enabled');
if(val('STRIPE_SECRET_KEY').includes('_live_')&&val('APP_BASE_URL').includes('localhost')) issues.push('Live Stripe key used with a localhost APP_BASE_URL');
if(!val('TRACKING_HASH_SECRET')) warnings.push('TRACKING_HASH_SECRET not set: click IP hashes are derived from the service key (fine, but rotating that key resets duplicate-click detection)');
if(!val('ADMIN_EMAILS')) warnings.push('No ADMIN_EMAILS configured for admin provisioning');
if(!existsSync(resolve('supabase/migrations/20261210000000_first_party_affiliate_ledger.sql'))) issues.push('Affiliate ledger migration missing');
if(!existsSync(resolve('netlify.toml'))) issues.push('Netlify config missing');
const legal=readFileSync(resolve('src/pages/public/Legal.tsx'),'utf8');
if(/\[(To be completed by counsel|payout schedule|Retention period)/.test(legal)) warnings.push('Legal policies contain unresolved placeholders; complete them before accepting real orders');
console.log('Nexus Luma deployment preflight (secrets never printed)');
for(const msg of issues) console.error('ERROR:',msg);
for(const msg of warnings) console.warn('WARNING:',msg);
console.log(`${required.length} required variables checked; ${issues.length} error(s), ${warnings.length} warning(s).`);
process.exitCode=issues.length?1:0;
