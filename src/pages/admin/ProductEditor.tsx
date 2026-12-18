import { PRODUCT_FORMATS } from '../../../shared/formats';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { estimateCommissionCents, parseMoneyToCents, parsePercentToBps } from '../../../shared/money';
import { licenseInputSchema, productInputSchema, type AssetType } from '../../../shared/schemas';
import { UPLOAD_POLICIES } from '../../../shared/uploadPolicy';
import { Icon } from '../../components/icons';
import { Alert, Badge, Field, PageHeader, Spinner, StatusBadge } from '../../components/ui';
import { api } from '../../lib/api';
import { formatBytes, formatMoney } from '../../lib/format';
import { supabase } from '../../lib/supabase';
import type { AssetRow, Category, ProductRow } from '../../lib/types';
import { scrollToTop } from '../../lib/smoothScroll';
import { SalesPageIntegration, payUrl } from '../../components/admin/SalesPageIntegration';
import { normaliseDomain } from '../../../shared/urls';
import { CopyButton } from '../../components/ui';

interface Check { key: string; ok: boolean; message: string }
const CHECK_LABELS: Record<string, string> = {
  required_fields: 'Product details', not_sample: 'Real product', license: 'Ownership', checkout: 'Checkout',
  tracking: 'Sales page & affiliate tracking', thank_you_page: 'Thank-you page', deliverables: 'Product file',
};

const lines = (s: string) => s.split('\n').map((l) => l.trim()).filter(Boolean);
const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);

const EMPTY = {
  name: '', slug: '', category_id: '', format: 'guide', short_description: '', transformation_description: '', full_description: '', image_url: '',
  price: '', currency: 'usd', commission_type: 'percentage' as 'percentage' | 'fixed', commission: '', commission_display: '', featured: false,
  sales_page_url: '', thank_you_page_url: '', checkout_configuration_id: '', marketing_headline: '', cta_text: '', target_audience: '', benefits: '',
  promo_description: '', promo_image_url: '', affiliate_instructions: '', approved_claims: '', social_captions: '',
  email_templates: [] as { subject: string; body: string }[], max_downloads: '', access_days: '', status: 'draft' as ProductRow['status'],
};
type Form = typeof EMPTY;

function fromRow(p: ProductRow): Form {
  return {
    name: p.name, slug: p.slug, category_id: p.category_id ?? '', format: p.format ?? 'guide', short_description: p.short_description, transformation_description: p.transformation_description,
    full_description: p.full_description, image_url: p.image_url ?? '', price: (p.price_cents / 100).toFixed(2), currency: p.currency, commission_type: p.commission_type,
    commission: p.commission_type === 'percentage' ? String(p.commission_value / 100) : (p.commission_value / 100).toFixed(2),
    commission_display: p.commission_display, featured: p.featured, sales_page_url: p.sales_page_url ?? '', thank_you_page_url: p.thank_you_page_url ?? '', checkout_configuration_id: p.checkout_configuration_id ?? '',
    marketing_headline: p.marketing_headline ?? '', cta_text: p.cta_text ?? '', target_audience: p.target_audience ?? '', benefits: p.benefits.join('\n'),
    promo_description: p.promo_description ?? '', promo_image_url: p.promo_image_url ?? '',
    affiliate_instructions: p.affiliate_instructions ?? '', approved_claims: p.approved_claims.join('\n'), social_captions: p.social_captions.join('\n---\n'),
    email_templates: p.email_templates ?? [], max_downloads: p.max_downloads ? String(p.max_downloads) : '', access_days: p.access_days ? String(p.access_days) : '', status: p.status,
  };
}

export default function ProductEditor() {
  const { id } = useParams();
  const navigate = useNavigate();
  const isNew = !id;
  const [form, setForm] = useState<Form>(EMPTY);
  const [loaded, setLoaded] = useState(isNew);
  const [isSample, setIsSample] = useState(false);
  const [categories, setCategories] = useState<Category[]>([]);
  const [assets, setAssets] = useState<AssetRow[]>([]);
  const [license, setLicense] = useState({ supplier_name: '', license_type: '', permitted_uses: '', verification_status: 'unverified' as 'unverified' | 'pending' | 'verified' | 'rejected', notes: '', license_document_key: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ kind: 'success' | 'error' | 'warning'; text: string } | null>(null);
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState<string | null>(null);
  const [existingKey, setExistingKey] = useState('');
  const [step, setStep] = useState(() => Math.min(7, Math.max(1, Number(new URLSearchParams(window.location.search).get('step')) || 1)));

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const live = form.status === 'published';

  const loadAssets = async () => {
    if (!id) return;
    const { data } = await supabase.from('product_assets').select('*').eq('product_id', id).order('created_at');
    setAssets((data as AssetRow[]) ?? []);
  };

  useEffect(() => {
    supabase.from('product_categories').select('*').order('name').then(({ data }) => setCategories((data as Category[]) ?? []));
    if (!id) return;
    (async () => {
      const [{ data: p }, { data: lic }] = await Promise.all([
        supabase.from('products').select('*').eq('id', id).maybeSingle(),
        supabase.from('product_licenses').select('*').eq('product_id', id).maybeSingle(),
      ]);
      if (p) {
        setForm(fromRow(p as ProductRow));
        setIsSample((p as ProductRow).is_sample);
      }
      if (lic) setLicense({ supplier_name: lic.supplier_name, license_type: lic.license_type, permitted_uses: lic.permitted_uses, verification_status: lic.verification_status, notes: lic.notes ?? '', license_document_key: lic.license_document_key ?? '' });
      await loadAssets();
      setLoaded(true);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const toPayload = () => {
    const price = parseMoneyToCents(form.price);
    const commission = form.commission_type === 'percentage' ? parsePercentToBps(form.commission) : parseMoneyToCents(form.commission);
    const nn = (s: string) => (s.trim() ? s.trim() : null);
    return productInputSchema.safeParse({
      name: form.name, slug: form.slug, category_id: form.category_id || null, format: form.format, short_description: form.short_description,
      transformation_description: form.transformation_description, full_description: form.full_description, image_url: form.image_url,
      price_cents: price ?? -1, currency: form.currency, commission_type: form.commission_type, commission_value: commission ?? -1,
      commission_display: form.commission_display, featured: form.featured, sales_page_url: form.sales_page_url, thank_you_page_url: form.thank_you_page_url, checkout_configuration_id: form.checkout_configuration_id,
      marketing_headline: nn(form.marketing_headline), cta_text: nn(form.cta_text), target_audience: nn(form.target_audience), benefits: lines(form.benefits),
      promo_description: nn(form.promo_description), promo_image_url: form.promo_image_url,
      affiliate_instructions: nn(form.affiliate_instructions), approved_claims: lines(form.approved_claims),
      social_captions: form.social_captions.split(/\n---\n/).map((s) => s.trim()).filter(Boolean),
      email_templates: form.email_templates.filter((t) => t.subject.trim() && t.body.trim()),
      max_downloads: form.max_downloads ? Number(form.max_downloads) : null, access_days: form.access_days ? Number(form.access_days) : null,
      status: form.status === 'published' ? 'draft' : form.status, // publishing only via the publish workflow
    });
  };

  const save = async (nextStatus?: 'draft' | 'ready_for_review' | 'archived') => {
    setMsg(null);
    const parsed = toPayload();
    if (!parsed.success) {
      const errs: Record<string, string> = {};
      for (const i of parsed.error.issues) errs[String(i.path[0])] ??= i.message;
      setErrors(errs);
      const firstBad = [1, 2, 3, 4, 5].find((n) => ({ 1: ['name', 'slug', 'category_id', 'short_description', 'transformation_description', 'full_description'], 2: ['price_cents', 'commission_type', 'commission_value', 'commission_display'], 3: ['image_url', 'max_downloads', 'access_days'], 4: ['sales_page_url', 'thank_you_page_url', 'checkout_configuration_id', 'marketing_headline', 'cta_text', 'target_audience', 'benefits'], 5: ['promo_description', 'promo_image_url', 'affiliate_instructions', 'approved_claims', 'social_captions', 'email_templates'] } as Record<number, string[]>)[n].some((f) => errs[f]));
      if (firstBad) setStep(firstBad);
      setMsg({ kind: 'error', text: 'Please fix the highlighted fields — steps with problems are marked with “!”.' });
      return null;
    }
    setErrors({});
    setBusy(true);
    const payload: Record<string, unknown> = { ...parsed.data };
    if (live && !nextStatus) delete payload.status; // keep published; DB blocks commercial-term changes on live products
    if (nextStatus) payload.status = nextStatus;
    const res = isNew ? await supabase.from('products').insert(payload).select('id').single() : await supabase.from('products').update(payload).eq('id', id!).select('id').single();
    setBusy(false);
    if (res.error) {
      setMsg({ kind: 'error', text: res.error.code === '23505' ? 'That slug is already in use.' : res.error.message });
      return null;
    }
    // Your own sales page: approve its domain so affiliate links and checkout can use it.
    const host = parsed.data.sales_page_url ? normaliseDomain(parsed.data.sales_page_url) : null;
    if (host && host !== window.location.hostname) {
      const dom = await supabase.from('approved_domains').upsert({ domain: host, note: `Sales page for ${parsed.data.name}` }, { onConflict: 'domain', ignoreDuplicates: true });
      if (dom.error) {
        setMsg({ kind: 'error', text: `Saved, but ${host} could not be approved as a sales page domain: ${dom.error.message}` });
        return res.data.id as string;
      }
    }
    if (nextStatus) set('status', nextStatus);
    setMsg({ kind: 'success', text: 'Saved.' });
    if (isNew) navigate(`/admin/products/${res.data.id}/edit?step=${step}`, { replace: true });
    return res.data.id as string;
  };

  const markOwned = async () => {
    if (!id) return;
    const next = { ...license, supplier_name: 'Nexus Luma LLC', license_type: 'owned', permitted_uses: license.permitted_uses || 'Sold directly by Nexus Luma to end customers.', verification_status: 'verified' as const };
    setLicense(next);
    const { error } = await supabase.from('product_licenses').upsert(
      { product_id: id, supplier_name: next.supplier_name, license_type: next.license_type, permitted_uses: next.permitted_uses, verification_status: 'verified', verified_at: new Date().toISOString(), notes: next.notes || null },
      { onConflict: 'product_id' },
    );
    setMsg(error ? { kind: 'error', text: error.message } : { kind: 'success', text: 'Marked as owned by Nexus Luma.' });
  };

  const saveLicense = async () => {
    const parsed = licenseInputSchema.safeParse({ ...license, notes: license.notes || null });
    if (!parsed.success || !id) return setMsg({ kind: 'error', text: 'Save the product first and complete the license fields.' });
    const { error } = await supabase.from('product_licenses').upsert(
      { product_id: id, ...parsed.data, license_document_key: license.license_document_key || null, ...(parsed.data.verification_status === 'verified' ? { verified_at: new Date().toISOString() } : {}) },
      { onConflict: 'product_id' },
    );
    setMsg(error ? { kind: 'error', text: error.message } : { kind: 'success', text: 'License saved.' });
  };

  const upload = async (assetType: AssetType, file: File) => {
    if (!id) return setMsg({ kind: 'error', text: 'Save the product before uploading files.' });
    setUploading(assetType);
    setMsg(null);
    try {
      const mimeType = file.type || 'application/octet-stream';
      const { uploadUrl, storageKey, headers } = await api<{ uploadUrl: string; storageKey: string; headers: Record<string, string> }>('/api/admin/uploads', {
        body: { productId: id, assetType, fileName: file.name, mimeType, fileSize: file.size },
      });
      const put = await fetch(uploadUrl, { method: 'PUT', headers, body: file });
      if (!put.ok) throw new Error(`Upload to storage failed (${put.status}). Check the R2 bucket CORS policy.`);
      const { publicUrl } = await api<{ publicUrl: string | null }>('/api/admin/uploads/complete', { body: { productId: id, assetType, storageKey, fileName: file.name } });
      if (assetType === 'product_image' && publicUrl) set('image_url', publicUrl);
      if (assetType === 'promo_image' && publicUrl) set('promo_image_url', publicUrl);
      if (assetType === 'license_document') {
        setLicense((l) => ({ ...l, license_document_key: storageKey }));
        await supabase.from('product_licenses').upsert({ product_id: id, license_document_key: storageKey }, { onConflict: 'product_id' });
      }
      await loadAssets();
      setMsg({ kind: 'success', text: `${file.name} uploaded${assetType === 'product_image' || assetType === 'promo_image' ? ' — save the product to use it' : ''}.` });
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    } finally {
      setUploading(null);
    }
  };

  /** Register a file that is already in the PRIVATE R2 bucket (server HEAD-verifies it). */
  const registerExisting = async () => {
    if (!id) return setMsg({ kind: 'error', text: 'Save the product before registering files.' });
    const key = existingKey.trim();
    if (!key) return;
    setUploading('existing');
    setMsg(null);
    try {
      const { asset } = await api<{ asset: AssetRow }>('/api/admin/uploads/existing', { body: { productId: id, assetType: 'deliverable', storageKey: key } });
      setExistingKey('');
      await loadAssets();
      setMsg({ kind: 'success', text: `${asset.file_name} (${formatBytes(asset.file_size)}) registered from R2.` });
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    } finally {
      setUploading(null);
    }
  };

  const removeAsset = async (a: AssetRow) => {
    if (!confirm(`Remove ${a.file_name}? The stored object is kept for audit purposes.`)) return;
    const { error } = await supabase.from('product_assets').delete().eq('id', a.id);
    if (error) setMsg({ kind: 'error', text: error.message });
    await loadAssets();
  };

  const removeProduct = async () => {
    if (!id || !confirm('Remove this product? It leaves the marketplace and its payment link stops selling. Never-sold products are deleted; products with sales history are archived so records stay intact.')) return;
    setBusy(true);
    try {
      const r = await api<{ outcome: 'deleted' | 'archived' }>('/api/admin/products/remove', { body: { productId: id } });
      if (r.outcome === 'deleted') navigate('/admin/products', { replace: true });
      else {
        set('status', 'archived');
        setMsg({ kind: 'success', text: 'Archived — this product has sales history, so it was hidden instead of deleted. Restore it any time.' });
      }
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const runChecks = async (publish: boolean) => {
    if (!id) return;
    if (!live) {
      const saved = await save('ready_for_review');
      if (!saved) return;
    }
    setBusy(true);
    try {
      const r = await api<{ published: boolean; checks: Check[] }>('/api/admin/publish', { body: { productId: id, dryRun: !publish } });
      setChecks(r.checks);
      if (r.published) {
        setStep(7);
        set('status', 'published');
        setMsg({ kind: 'success', text: form.sales_page_url.trim()
          ? 'Published. Make sure the payment link is on your sales page’s Buy Now button.'
          : 'Published. Your simple sales page is live and affiliates can promote this product.' });
      } else if (publish) setMsg({ kind: 'warning', text: 'Not published — resolve the failed checks below.' });
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  if (!loaded) return <Spinner />;

  const priceCents = parseMoneyToCents(form.price);
  const commVal = form.commission_type === 'percentage' ? parsePercentToBps(form.commission) : parseMoneyToCents(form.commission);
  const est = priceCents != null && commVal != null ? estimateCommissionCents(priceCents, form.commission_type, Math.min(commVal, form.commission_type === 'fixed' ? priceCents : 10000)) : null;

  const fileInput = (type: AssetType, label: string) => (
    <div>
      <label className="label" htmlFor={`up-${type}`}>{label}</label>
      <input id={`up-${type}`} type="file" accept={UPLOAD_POLICIES[type].extensions.map((e) => `.${e}`).join(',')} disabled={!id || uploading !== null}
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(type, f); e.target.value = ''; }} className="text-sm" />
      <p className="mt-1 text-xs text-mist">Allowed: {UPLOAD_POLICIES[type].extensions.join(', ')} · max {formatBytes(UPLOAD_POLICIES[type].maxBytes)}{uploading === type ? ' · uploading…' : ''}</p>
    </div>
  );
  const txt = (k: keyof Form, label: string, opts: { rows?: number; hint?: string; disabled?: boolean } = {}) => (
    <Field label={label} htmlFor={k} error={errors[k as string]} hint={opts.hint}>
      {opts.rows ? (
        <textarea id={k} rows={opts.rows} className="input" value={form[k] as string} onChange={(e) => set(k, e.target.value as never)} disabled={opts.disabled} />
      ) : (
        <input id={k} className="input" value={form[k] as string} onChange={(e) => set(k, e.target.value as never)} disabled={opts.disabled} />
      )}
    </Field>
  );

  const STEP_FIELDS: Record<number, string[]> = {
    1: ['name', 'slug', 'category_id', 'short_description', 'transformation_description', 'full_description'],
    2: ['price_cents', 'commission_type', 'commission_value', 'commission_display'],
    3: ['image_url', 'max_downloads', 'access_days'],
    4: ['sales_page_url', 'thank_you_page_url', 'checkout_configuration_id', 'marketing_headline', 'cta_text', 'target_audience', 'benefits'],
    5: ['promo_description', 'promo_image_url', 'affiliate_instructions', 'approved_claims', 'social_captions', 'email_templates'],
    6: [],
    7: [],
  };
  const errCount = (n: number) => STEP_FIELDS[n].filter((f) => errors[f]).length;
  const deliverables = assets.filter((a) => a.asset_type === 'deliverable');
  const STEPS = ['Product Details', 'Pricing & Commission', 'Images & Files', 'Sales Page & Checkout', 'Affiliate Resources', 'Licensing & Verification', 'Review & Publish'];
  const go = (n: number) => { setStep(n); scrollToTop({ smooth: true }); };

  return (
    <div className="space-y-6">
      <PageHeader eyebrow={isNew ? 'Add product' : 'Edit product'} title={isNew ? 'New product' : form.name || 'Edit product'}
        description="Work through each step and save a draft at any time. Publishing runs the server checks for license, checkout, affiliate tracking and files.">
        {!isNew && <StatusBadge status={form.status} />}
        {isSample && <Badge tone="amber">Sample</Badge>}
        <Link className="btn-secondary btn-sm" to="/admin/products">All products</Link>
      </PageHeader>

      {/* Stepper */}
      <nav aria-label="Product setup steps" className="overflow-x-auto">
        <ol className="flex min-w-max gap-2 lg:grid lg:min-w-0 lg:grid-cols-7">
          {STEPS.map((label, idx) => {
            const n = idx + 1;
            const current = step === n;
            const errs = errCount(n);
            return (
              <li key={label}>
                <button type="button" onClick={() => go(n)} aria-current={current ? 'step' : undefined}
                  className={`flex w-full items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-xs transition ${current ? 'border-glow/50 bg-accent/20 text-white' : 'border-line bg-white/[0.02] text-mist hover:text-white'}`}>
                  <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${errs ? 'bg-red-500/80 text-white' : current ? 'bg-accent text-white' : 'bg-white/10'}`}>{errs ? '!' : n}</span>
                  <span className="font-medium leading-tight">{label}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {live && <Alert kind="info">This product is live. Price, commission, checkout configuration, slug and sales page are locked — Unpublish to change them.</Alert>}

      <div className="card space-y-5 p-5 sm:p-7">
        <h2 className="h2">Step {step} — {STEPS[step - 1]}</h2>

        {step === 1 && (
          <>
            <div className="grid gap-5 md:grid-cols-2">
              <Field label="Product name" htmlFor="name" error={errors.name}>
                <input id="name" className="input" value={form.name} onChange={(e) => { set('name', e.target.value); if (isNew) set('slug', slugify(e.target.value)); }} />
              </Field>
              <Field label="Category" htmlFor="category_id" error={errors.category_id}>
                <select id="category_id" className="input" value={form.category_id} onChange={(e) => set('category_id', e.target.value)}>
                  <option value="">Choose…</option>
                  {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </Field>
              <Field label="Format" htmlFor="format" hint="Sets the badge and mockup style on the marketplace card.">
                <select id="format" className="input" value={form.format} onChange={(e) => set('format', e.target.value)}>
                  {PRODUCT_FORMATS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
                </select>
              </Field>
              <label className="flex min-h-[44px] items-center gap-2 self-end text-sm"><input type="checkbox" className="h-4 w-4 accent-accent" checked={form.featured} onChange={(e) => set('featured', e.target.checked)} /> Featured offer (shown on the homepage)</label>
            </div>
            {txt('short_description', 'Description', { rows: 3, hint: 'What the customer gets, in one or two sentences.' })}
            <details className="rounded-xl border border-line p-4" open={Boolean(errors.slug || errors.transformation_description || errors.full_description)}>
              <summary className="cursor-pointer text-sm font-semibold text-white">More options (optional)</summary>
              <div className="mt-4 space-y-5">
                {txt('slug', 'Link name', { disabled: live, hint: 'Used in the payment link /pay/<link-name>. Lowercase letters, numbers and dashes.' })}
                {txt('transformation_description', 'Transformation statement', { rows: 2, hint: 'The before → after outcome. If empty, the description is used.' })}
                {txt('full_description', 'Long description', { rows: 7, hint: 'Shown on the hosted sales page. If empty, the description is used.' })}
              </div>
            </details>
          </>
        )}

        {step === 2 && (
          <>
            <div className="grid gap-5 md:grid-cols-3">
              <Field label="Price (USD)" htmlFor="price" error={errors.price_cents}><input id="price" className="input" inputMode="decimal" placeholder="49.00" value={form.price} onChange={(e) => set('price', e.target.value)} disabled={live} /></Field>
              <Field label="Commission type" htmlFor="ctype">
                <select id="ctype" className="input" value={form.commission_type} onChange={(e) => set('commission_type', e.target.value as Form['commission_type'])} disabled={live}>
                  <option value="percentage">Percentage of sale</option>
                  <option value="fixed">Fixed amount per sale</option>
                </select>
              </Field>
              <Field label={form.commission_type === 'percentage' ? 'Commission rate (%)' : 'Commission ($)'} htmlFor="commission" error={errors.commission_value}>
                <input id="commission" className="input" inputMode="decimal" value={form.commission} onChange={(e) => set('commission', e.target.value)} disabled={live} />
              </Field>
            </div>
            <div className="rounded-xl border border-glow/25 bg-accent/10 p-4 text-sm">Estimated gross commission per qualifying sale: <strong className="text-white">{est != null ? formatMoney(est) : '—'}</strong></div>
            {txt('commission_display', 'Commission terms text', { hint: 'Shown to affiliates, e.g. “40% per sale, approved after the 30-day refund window.” The amount paid always comes from the price and commission above.' })}
          </>
        )}

        {step === 3 && (
          <>
            {!id && <Alert kind="info">Save a draft first — files are attached to a saved product. <button className="font-semibold underline" onClick={() => void save()}>Save draft now</button></Alert>}
            <div className="grid gap-5 md:grid-cols-2">
              <div className="space-y-3">
                {fileInput('product_image', 'Product cover image')}
                {txt('image_url', 'Product image URL', { hint: 'Filled automatically when you upload a cover image.' })}
              </div>
              {form.image_url ? <img src={form.image_url} alt="Cover preview" className="aspect-[16/10] w-full rounded-xl object-cover" /> : <div className="flex aspect-[16/10] items-center justify-center rounded-xl border border-dashed border-line text-sm text-mist">No cover image yet</div>}
            </div>
            <div className="border-t border-line pt-5">
              {fileInput('deliverable', 'Product files customers receive (ZIP, PDF, workbook…)')}
              <ul className="mt-3 divide-y divide-line text-sm">
                {deliverables.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5"><span>{a.file_name} · <span className="text-mist">{formatBytes(a.file_size)}</span> {a.verified && <Badge tone="green">verified in storage</Badge>}</span><button className="text-sm text-red-300 underline" onClick={() => void removeAsset(a)}>Remove</button></li>
                ))}
                {deliverables.length === 0 && <li className="py-2 text-mist">No product files uploaded yet.</li>}
              </ul>
              <div className="mt-4 rounded-xl border border-line p-4">
                <label htmlFor="r2key" className="block text-sm font-semibold text-white">Already in R2? Register an existing file</label>
                <p className="mt-1 text-xs text-mist">Enter the object key exactly as it appears in your <strong>private</strong> bucket (e.g. <code>courses/focus-workbook-v2.zip</code>). The server checks that it exists and meets the file policy.</p>
                <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                  <input id="r2key" className="input" placeholder="folder/file.zip" value={existingKey} onChange={(e) => setExistingKey(e.target.value)} />
                  <button type="button" className="btn-secondary shrink-0" disabled={!existingKey.trim() || uploading === 'existing'} onClick={() => void registerExisting()}>{uploading === 'existing' ? 'Checking…' : 'Register file'}</button>
                </div>
              </div>
            </div>
            <div className="grid gap-5 md:grid-cols-2">
              {txt('max_downloads', 'Max downloads per purchase', { hint: 'Blank = unlimited' })}
              {txt('access_days', 'Access period in days', { hint: 'Blank = no expiry' })}
            </div>
          </>
        )}

        {step === 4 && (() => {
          const own = form.sales_page_url.trim();
          const link = form.slug ? payUrl(form.slug) : '';
          return (
            <>
              {txt('sales_page_url', 'Sales page URL', { hint: 'Your sales page, for example https://smartcreditmethod.com. Leave empty and we create a simple page for you.', disabled: live })}
              {link && (
                <div className="rounded-2xl border border-glow/30 bg-accent/10 p-5">
                  <p className="label mb-2">Payment link</p>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input readOnly className="input flex-1 font-mono text-sm text-sky" value={link} aria-label="Payment link" onFocus={(e) => e.currentTarget.select()} />
                    <CopyButton text={link} label="Copy payment link" copiedLabel="Copied" className="btn-primary" toastText="Payment link copied" />
                  </div>
                  <p className="mt-3 flex items-start gap-2 text-sm font-medium text-white">
                    <Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                    {own ? 'Make sure to add this payment link to your sales page’s Buy Now button.' : 'Your simple sales page uses this payment link automatically.'}
                  </p>
                </div>
              )}
              <details className="rounded-xl border border-line p-4">
                <summary className="cursor-pointer text-sm font-semibold text-white">More options (optional)</summary>
                <div className="mt-4 space-y-5">
                  {txt('thank_you_page_url', 'Your own thank-you page', { hint: 'Leave empty: after paying, buyers see a page with the product image, name and a Download button.' })}
                  {txt('checkout_configuration_id', 'Stripe Price ID', { hint: 'Leave blank to charge the price from step 2. If set, it must match exactly.', disabled: live })}
                  <div className="grid gap-5 md:grid-cols-2">
                    {txt('marketing_headline', 'Headline for the simple sales page')}
                    {txt('cta_text', 'Buy button text', { hint: 'Simple sales page only' })}
                  </div>
                  {txt('target_audience', 'Who it is for', { rows: 2 })}
                  {txt('benefits', 'Benefits (one per line)', { rows: 4 })}
                  {form.slug && <SalesPageIntegration productId={id} slug={form.slug} salesPageUrl={form.sales_page_url} thankYouUrl={form.thank_you_page_url} published={live} />}
                </div>
              </details>
            </>
          );
        })()}

        {step === 5 && (
          <>
            <Alert kind="info">
              Affiliates get their own link automatically when they select this product: <code className="font-mono text-xs">{window.location.origin}/go/{form.slug || 'your-slug'}?ref=NL-AF-…</code>.
              Commission is paid at the rate in step 2, locked in at the time of each sale.
            </Alert>
            {txt('promo_description', 'Promotional description', { rows: 3 })}
            {txt('affiliate_instructions', 'Affiliate instructions', { rows: 3 })}
            {txt('approved_claims', 'Approved marketing claims (one per line)', { rows: 4 })}
            {txt('social_captions', 'Social captions — separate with a line containing ---; {{link}} inserts the affiliate link', { rows: 5 })}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2"><span className="label mb-0">Email templates ({'{{link}}'} inserts the affiliate link)</span>
                <button type="button" className="btn-secondary btn-sm" onClick={() => set('email_templates', [...form.email_templates, { subject: '', body: '' }])}><Icon name="plus" className="h-4 w-4" />Add template</button></div>
              {form.email_templates.map((t, i) => (
                <div key={i} className="space-y-2 rounded-xl border border-line p-3">
                  <input className="input" aria-label={`Template ${i + 1} subject`} placeholder="Subject" value={t.subject} onChange={(e) => set('email_templates', form.email_templates.map((x, j) => (j === i ? { ...x, subject: e.target.value } : x)))} />
                  <textarea className="input" rows={4} aria-label={`Template ${i + 1} body`} placeholder="Body" value={t.body} onChange={(e) => set('email_templates', form.email_templates.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)))} />
                  <button type="button" className="text-sm text-red-300 underline" onClick={() => set('email_templates', form.email_templates.filter((_, j) => j !== i))}>Remove</button>
                </div>
              ))}
            </div>
            <div className="grid gap-5 border-t border-line pt-5 md:grid-cols-2">
              <div className="space-y-3">{fileInput('promo_image', 'Promotional image')}{txt('promo_image_url', 'Promotional image URL')}</div>
              {fileInput('marketing_resource', 'Marketing resource (images, PDF, ZIP, MP4)')}
            </div>
            <ul className="text-sm">{assets.filter((a) => a.asset_type === 'marketing_resource' || a.asset_type === 'promo_image').map((a) => <li key={a.id} className="flex justify-between py-1.5"><span>{a.file_name}</span><button className="text-red-300 underline" onClick={() => void removeAsset(a)}>Remove</button></li>)}</ul>
          </>
        )}

        {step === 6 && (
          <>
            <div className="card flex flex-wrap items-center justify-between gap-3 p-4">
              <p className="text-sm text-white/85">Did Nexus Luma create this product? Owned products need no third-party license document.</p>
              <button type="button" className="btn-secondary btn-sm" disabled={!id} onClick={() => void markOwned()}>Mark as owned by Nexus Luma</button>
            </div>
            <div className="grid gap-5 md:grid-cols-2">
              <Field label="Supplier" htmlFor="lsup"><input id="lsup" className="input" value={license.supplier_name} onChange={(e) => setLicense({ ...license, supplier_name: e.target.value })} /></Field>
              <Field label="Commercial license type" htmlFor="ltype"><input id="ltype" className="input" value={license.license_type} onChange={(e) => setLicense({ ...license, license_type: e.target.value })} /></Field>
            </div>
            <Field label="Permitted uses" htmlFor="luses"><textarea id="luses" rows={3} className="input" value={license.permitted_uses} onChange={(e) => setLicense({ ...license, permitted_uses: e.target.value })} /></Field>
            {fileInput('license_document', 'Licensing document')}
            <p className="text-sm">{license.license_document_key ? <Badge tone="green">License document on file</Badge> : <Badge tone="amber">No license document</Badge>}</p>
            <div className="grid gap-5 md:grid-cols-2">
              <Field label="Verification status" htmlFor="lver">
                <select id="lver" className="input" value={license.verification_status} onChange={(e) => setLicense({ ...license, verification_status: e.target.value as typeof license.verification_status })}>
                  <option value="unverified">Unverified</option><option value="pending">Pending review</option><option value="verified">Verified</option><option value="rejected">Rejected</option>
                </select>
              </Field>
              <Field label="Notes" htmlFor="lnotes"><input id="lnotes" className="input" value={license.notes} onChange={(e) => setLicense({ ...license, notes: e.target.value })} /></Field>
            </div>
            <button className="btn-secondary" disabled={!id} onClick={() => void saveLicense()}>Save license</button>
            {!id && <p className="muted">Save the product draft before recording its license.</p>}
          </>
        )}

        {step === 7 && (
          <>
            <dl className="grid gap-px overflow-hidden rounded-xl border border-line bg-line text-sm sm:grid-cols-2">
              {[
                ['Name', form.name || '—'],
                ['Category', categories.find((c) => c.id === form.category_id)?.name ?? '—'],
                ['Price', priceCents != null ? formatMoney(priceCents) : '—'],
                ['Commission', `${form.commission || '—'}${form.commission_type === 'percentage' ? '%' : ' $'} · est. ${est != null ? formatMoney(est) : '—'} per sale`],
                ['Sales page', form.sales_page_url || `${window.location.origin}/offer/${form.slug || '…'}`],
                ['Thank-you page', form.thank_you_page_url || `${window.location.origin}/checkout/success (hosted)`],
                ['Payment link (Buy Now button)', form.slug ? payUrl(form.slug) : '—'],
                ['Affiliate link', `${window.location.origin}/go/${form.slug || '…'}?ref=NL-AF-…`],
                ['Product files', `${deliverables.length} uploaded`],
                ['License', `${license.verification_status}${license.license_document_key ? ' · document on file' : ' · no document'}`],
              ].map(([k, v]) => <div key={k} className="bg-night/90 p-3"><dt className="text-xs uppercase tracking-wider text-mist">{k}</dt><dd className="mt-1 break-words text-white">{v}</dd></div>)}
            </dl>
            {checks && (
              <ul className="space-y-2 text-sm" aria-live="polite">
                {checks.map((c) => (
                  <li key={c.key} className={`flex flex-wrap items-start gap-3 rounded-xl border p-3 ${c.ok ? 'border-emerald-400/20 bg-emerald-400/5' : 'border-red-400/25 bg-red-500/5'}`}>
                    <Icon name={c.ok ? 'check' : 'x'} className={`mt-0.5 h-4 w-4 shrink-0 ${c.ok ? 'text-emerald-300' : 'text-red-300'}`} />
                    <span className="min-w-0 flex-1"><strong>{CHECK_LABELS[c.key] ?? c.key}:</strong> <span className="text-mist">{c.message}</span></span>
                    {!c.ok && c.key === 'license' && <button type="button" className="btn-primary btn-sm" disabled={busy} onClick={() => void markOwned().then(() => runChecks(false))}>I own this product</button>}
                    {!c.ok && (c.key === 'required_fields' || c.key === 'deliverables') && <button type="button" className="btn-secondary btn-sm" onClick={() => go(c.key === 'deliverables' ? 3 : 1)}>Fix</button>}
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap gap-2">
              {!live && form.status !== 'archived' && <button className="btn-secondary" disabled={busy || !id} onClick={() => void runChecks(false)}>Validate (checkout, delivery, pages)</button>}
              {!live && <button className="btn-primary" disabled={busy || !id || isSample} onClick={() => void runChecks(true)}>{busy ? 'Working…' : 'Publish to marketplace'}</button>}
              {live && <Link className="btn-secondary" to={`/marketplace/${form.slug}`}>View in marketplace</Link>}
              {live && <button className="btn-secondary" disabled={busy} onClick={() => void save('draft')}>Unpublish</button>}
              {form.status !== 'archived' && !isNew && <button className="btn-ghost" disabled={busy} onClick={() => void save('archived')}>Archive</button>}
              {form.status === 'archived' && <button className="btn-secondary" disabled={busy} onClick={() => void save('draft')}>Restore to draft</button>}
              {!isNew && <button className="btn-ghost text-red-300" disabled={busy} onClick={() => void removeProduct()}>Remove product</button>}
            </div>
            {!id && <p className="muted">Save a draft first to run checks.</p>}
          </>
        )}
      </div>

      {/* Footer actions */}
      <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-between gap-2 border-t border-line bg-night/90 px-4 py-3 backdrop-blur-xl sm:-mx-6 sm:px-6 lg:-mx-10 lg:px-10">
        <button className="btn-ghost" disabled={step === 1} onClick={() => go(step - 1)}>Back</button>
        <div className="flex gap-2">
          <button className="btn-secondary" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : live ? 'Save changes' : 'Save draft'}</button>
          {step < 7 && <button className="btn-primary" onClick={() => go(step + 1)}>Next: {STEPS[step]}</button>}
        </div>
      </div>
    </div>
  );
}
