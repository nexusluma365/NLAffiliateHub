#!/usr/bin/env node
/** Safe local preflight: never prints secret values. Run after setting env. */
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
const required = ['APP_BASE_URL','SUPABASE_URL','SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY','VITE_SUPABASE_URL','VITE_SUPABASE_ANON_KEY','STRIPE_SECRET_KEY','STRIPE_WEBHOOK_SECRET','REWARDFUL_API_SECRET','REWARDFUL_WEBHOOK_SECRET','REWARDFUL_TRACKED_HOSTS','R2_ACCOUNT_ID','R2_PRIVATE_BUCKET','R2_PUBLIC_BUCKET','R2_PUBLIC_BASE_URL','VITE_R2_PUBLIC_BASE_URL','R2_ACCESS_KEY_ID','R2_SECRET_ACCESS_KEY','RESEND_API_KEY','EMAIL_FROM','SUPPORT_EMAIL'];
const issues=[]; const warnings=[];
const val=k=>process.env[k]?.trim()||'';
for(const key of required) if(!val(key)) issues.push(`Missing ${key}`);
for(const [key,prefix] of [['STRIPE_SECRET_KEY','sk_'],['STRIPE_WEBHOOK_SECRET','whsec_'],['RESEND_API_KEY','re_']]) if(val(key)&&!val(key).startsWith(prefix)) issues.push(`${key} has unexpected format`);
for(const key of ['APP_BASE_URL','SUPABASE_URL','VITE_SUPABASE_URL','R2_PUBLIC_BASE_URL']) if(val(key)){try{const u=new URL(val(key));if(u.protocol!=='https:') issues.push(`${key} must be HTTPS`)}catch{issues.push(`${key} is not a valid URL`)}}
if(val('APP_BASE_URL')&&val('REWARDFUL_TRACKED_HOSTS')) {const host=new URL(val('APP_BASE_URL')).hostname.toLowerCase();if(!val('REWARDFUL_TRACKED_HOSTS').split(',').map(x=>x.trim().toLowerCase()).includes(host)) issues.push('APP_BASE_URL hostname is missing from REWARDFUL_TRACKED_HOSTS')}
if(val('SUPABASE_URL')&&val('VITE_SUPABASE_URL')&&val('SUPABASE_URL')!==val('VITE_SUPABASE_URL')) issues.push('Supabase browser and server URLs differ');
if(val('SUPABASE_ANON_KEY')&&val('VITE_SUPABASE_ANON_KEY')&&val('SUPABASE_ANON_KEY')!==val('VITE_SUPABASE_ANON_KEY')) issues.push('Supabase browser and server anon keys differ');
if(val('R2_PUBLIC_BASE_URL')&&val('VITE_R2_PUBLIC_BASE_URL')&&val('R2_PUBLIC_BASE_URL')!==val('VITE_R2_PUBLIC_BASE_URL')) warnings.push('Public R2 URLs differ');
if(val('R2_PRIVATE_BUCKET')&&val('R2_PUBLIC_BUCKET')&&val('R2_PRIVATE_BUCKET')===val('R2_PUBLIC_BUCKET')) issues.push('Private and public R2 buckets must differ');
if(!val('REWARDFUL_DEFAULT_CAMPAIGN_ID')) warnings.push('No default Rewardful campaign; each product must have an explicit mapping');
if(!val('ADMIN_EMAILS')) warnings.push('No ADMIN_EMAILS configured for admin provisioning');
if(!existsSync(resolve('supabase/migrations'))) issues.push('Supabase migrations directory missing');
if(!existsSync(resolve('netlify.toml'))) issues.push('Netlify config missing');
const legal=readFileSync(resolve('src/pages/public/Legal.tsx'),'utf8');
if(legal.includes('[To be completed by counsel.]')||legal.includes('[cookie duration]')) warnings.push('Legal policies contain unresolved placeholders; do not launch sales yet');
console.log('Nexus Luma deployment preflight (secrets never printed)');
for(const msg of issues) console.error('ERROR:',msg);
for(const msg of warnings) console.warn('WARNING:',msg);
console.log(`${required.length} required variables checked; ${issues.length} error(s), ${warnings.length} warning(s).`);
process.exitCode=issues.length?1:0;
