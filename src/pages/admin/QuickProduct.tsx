import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { estimateCommissionCents, parseMoneyToCents, parsePercentToBps } from '../../../shared/money';
import { productInputSchema, type AssetType } from '../../../shared/schemas';
import { UPLOAD_POLICIES, checkUpload, mimeForExtension } from '../../../shared/uploadPolicy';
import { Icon } from '../../components/icons';
import { Alert, CopyButton, Field, PageHeader } from '../../components/ui';
import { api } from '../../lib/api';
import { formatBytes, formatMoney } from '../../lib/format';
import { supabase } from '../../lib/supabase';
import type { Category } from '../../lib/types';

interface Check { key: string; ok: boolean; message: string }
type StepState = 'todo' | 'doing' | 'done' | 'error';
type ProgressKey = 'save' | 'cover' | 'file' | 'publish';
const PROGRESS_LABELS: Record<ProgressKey, string> = { save: 'Saving product', cover: 'Uploading cover image', file: 'Uploading product file', publish: 'Publishing & creating payment link' };
const CHECK_LABELS: Record<string, string> = {
  required_fields: 'Product details', checkout: 'Checkout', thank_you_page: 'Thank-you page', deliverables: 'Product file', not_sample: 'Real product',
};

const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70);
const mimeOf = (f: File) => f.type || mimeForExtension(f.name) || 'application/octet-stream';
const accept = (t: AssetType) => UPLOAD_POLICIES[t].extensions.map((e) => `.${e}`).join(',');

/** PUT to the presigned R2 URL with progress (fetch has no upload progress). */
function putWithProgress(url: string, headers: Record<string, string>, file: File, onProgress: (pct: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Storage rejected the upload (HTTP ${xhr.status}).`)));
    xhr.onerror = () => reject(new Error('The upload could not reach storage. Check your connection and the R2 bucket CORS policy, then try again.'));
    xhr.send(file);
  });
}

function StepHeading({ n, title, hint }: { n: number; title: string; hint: string }) {
  return (
    <div className="flex items-start gap-3">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-bold text-white">{n}</span>
      <div>
        <h2 className="h2">{title}</h2>
        <p className="text-sm text-mist">{hint}</p>
      </div>
    </div>
  );
}

/**
 * "Add product" in three steps: details, file, price & publish. Uses the same server endpoints and
 * publish checks as the full editor; publishing sets up ownership and the sales page domain itself.
 */
export default function QuickProduct() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [cover, setCover] = useState<File | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [price, setPrice] = useState('');
  const [commission, setCommission] = useState('50');
  const [salesPageUrl, setSalesPageUrl] = useState('');

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<Record<ProgressKey, StepState>>({ save: 'todo', cover: 'todo', file: 'todo', publish: 'todo' });
  const [filePct, setFilePct] = useState(0);
  const [failedChecks, setFailedChecks] = useState<Check[] | null>(null);
  // Remembered between attempts so a retry never creates a second product or re-uploads a finished file.
  const [productId, setProductId] = useState<string | null>(null);
  const [slug, setSlug] = useState<string | null>(null);
  const [uploaded, setUploaded] = useState<{ cover?: File; file?: File }>({});
  const [done, setDone] = useState(false);

  useEffect(() => {
    supabase.from('product_categories').select('*').order('name').then(({ data }) => {
      const cats = (data as Category[]) ?? [];
      setCategories(cats);
      setCategoryId((c) => c || cats[0]?.id || '');
    });
  }, []);

  const priceCents = parseMoneyToCents(price);
  const commissionBps = parsePercentToBps(commission);
  const perSale = priceCents && commissionBps ? estimateCommissionCents(priceCents, 'percentage', commissionBps) : null;
  const origin = window.location.origin;
  const payLink = slug ? `${origin}/pay/${slug}` : '';
  const ownPage = salesPageUrl.trim() !== '';

  const validate = () => {
    const e: Record<string, string> = {};
    if (name.trim().length < 2) e.name = 'Enter the product name.';
    if (description.trim().length < 10) e.description = 'Describe what the customer gets (at least a sentence).';
    if (!categoryId) e.category = 'Choose a category.';
    if (!uploaded.cover) {
      if (!cover) e.cover = 'Choose a cover image.';
      else { const c = checkUpload('product_image', cover.name, mimeOf(cover), cover.size); if (!c.ok) e.cover = c.reason; }
    }
    if (!uploaded.file) {
      if (!file) e.file = 'Choose the file customers download after paying.';
      else { const c = checkUpload('deliverable', file.name, mimeOf(file), file.size); if (!c.ok) e.file = c.reason; }
    }
    if (!priceCents || priceCents < 50) e.price = 'Enter a price of at least $0.50.';
    if (!commissionBps || commissionBps <= 0 || commissionBps >= 10_000) e.commission = 'Enter a commission between 1 and 99%.';
    if (ownPage && !/^https:\/\/[^\s/]+\.[^\s]+/i.test(salesPageUrl.trim())) e.sales = 'Enter the full address, starting with https:// (or leave it empty).';
    return e;
  };

  const step = (k: ProgressKey, s: StepState) => setProgress((p) => ({ ...p, [k]: s }));
  /** Editing a field clears its error straight away. */
  const clear = (key: string) => setErrors((e) => { if (!e[key]) return e; const { [key]: _gone, ...rest } = e; void _gone; return rest; });

  const uploadAsset = async (id: string, assetType: 'product_image' | 'deliverable', f: File, onPct?: (n: number) => void) => {
    const { uploadUrl, storageKey, headers } = await api<{ uploadUrl: string; storageKey: string; headers: Record<string, string> }>('/api/admin/uploads', {
      body: { productId: id, assetType, fileName: f.name, mimeType: mimeOf(f), fileSize: f.size },
    });
    await putWithProgress(uploadUrl, headers, f, onPct ?? (() => {}));
    return api<{ publicUrl: string | null }>('/api/admin/uploads/complete', { body: { productId: id, assetType, storageKey, fileName: f.name } });
  };

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setFormError(null);
    setFailedChecks(null);
    const e = validate();
    setErrors(e);
    if (Object.keys(e).length) {
      document.getElementById(`qp-${Object.keys(e)[0]}`)?.focus();
      return;
    }
    setRunning(true);
    let current: ProgressKey = 'save';
    try {
      // 1. Product row (draft).
      let id = productId;
      let s = slug;
      const text = description.trim();
      const parsed = productInputSchema.safeParse({
        name: name.trim(), slug: s ?? (slugify(name) || 'product'), category_id: categoryId,
        short_description: text.slice(0, 300), transformation_description: '', full_description: text,
        image_url: null, price_cents: priceCents, currency: 'usd', commission_type: 'percentage', commission_value: commissionBps,
        commission_display: '', featured: false, sales_page_url: salesPageUrl.trim(), thank_you_page_url: '',
        checkout_configuration_id: '', marketing_headline: null, cta_text: null, target_audience: null, benefits: [],
        promo_description: null, promo_image_url: '', affiliate_instructions: null, approved_claims: [], social_captions: [],
        email_templates: [], max_downloads: null, access_days: null, status: 'draft',
      });
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'Please check the form.');
      step('save', 'doing');
      if (!id) {
        const base = parsed.data.slug;
        for (let n = 1; n <= 20 && !id; n++) {
          const candidate = n === 1 ? base : `${base}-${n}`;
          const res = await supabase.from('products').insert({ ...parsed.data, slug: candidate }).select('id, slug').single();
          if (res.error && res.error.code !== '23505') throw new Error(res.error.message);
          if (!res.error) { id = res.data.id as string; s = res.data.slug as string; }
        }
        if (!id) throw new Error('Could not create a unique link for this product name. Try a slightly different name.');
        setProductId(id);
        setSlug(s);
      } else {
        const rest: Partial<typeof parsed.data> = { ...parsed.data };
        delete rest.slug; // the payment link never changes once created
        delete rest.image_url; // keep the uploaded cover
        const res = await supabase.from('products').update(rest).eq('id', id);
        if (res.error) throw new Error(res.error.message);
      }
      step('save', 'done');

      // 2. Cover image (public bucket) → product image.
      current = 'cover';
      if (!uploaded.cover && cover) {
        step('cover', 'doing');
        const { publicUrl } = await uploadAsset(id, 'product_image', cover);
        if (!publicUrl) throw new Error('The cover image uploaded but has no public address. Check R2_PUBLIC_BASE_URL.');
        const res = await supabase.from('products').update({ image_url: publicUrl }).eq('id', id);
        if (res.error) throw new Error(res.error.message);
        setUploaded((u) => ({ ...u, cover }));
      }
      step('cover', 'done');

      // 3. Product file (private bucket; only paying customers get short-lived download links).
      current = 'file';
      if (!uploaded.file && file) {
        step('file', 'doing');
        setFilePct(0);
        await uploadAsset(id, 'deliverable', file, setFilePct);
        setUploaded((u) => ({ ...u, file }));
      }
      step('file', 'done');

      // 4. Publish: the server re-checks everything and only then turns on the payment link.
      current = 'publish';
      step('publish', 'doing');
      await supabase.from('products').update({ status: 'ready_for_review' }).eq('id', id);
      const r = await api<{ published: boolean; checks: Check[] }>('/api/admin/publish', { body: { productId: id, dryRun: false } });
      if (!r.published) {
        step('publish', 'error');
        setFailedChecks(r.checks.filter((c) => !c.ok));
        return;
      }
      step('publish', 'done');
      setDone(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      step(current, 'error');
      setFormError((err as Error).message);
    } finally {
      setRunning(false);
    }
  };

  if (done && slug && productId) {
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        <PageHeader eyebrow="Product live" title={`${name.trim()} is ready to sell`} description="It's on the marketplace, and affiliates can pick it in their dashboard." />
        <section className="card space-y-3 border-glow/40 p-6" aria-labelledby="pay-title">
          <h2 id="pay-title" className="h2">Your payment link</h2>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input readOnly className="input flex-1 font-mono text-sm text-sky" value={payLink} aria-label="Payment link" onFocus={(e) => e.currentTarget.select()} />
            <CopyButton text={payLink} label="Copy payment link" copiedLabel="Copied" className="btn-primary" toastText="Payment link copied" />
          </div>
          <p className="text-sm text-mist">Paste it into your sales page's Buy Now button. It opens checkout for {formatMoney(priceCents ?? 0)}; after payment the buyer lands on a thank-you page with a Download button, and the affiliate who sent them is credited.</p>
        </section>
        <div className="flex flex-wrap gap-2">
          <a className="btn-secondary" href={payLink} target="_blank" rel="noopener noreferrer">Test checkout <Icon name="external" className="h-4 w-4" /></a>
          <Link className="btn-secondary" to="/admin/products/new">Add another product</Link>
          <Link className="btn-ghost" to={`/admin/products/${productId}/edit`}>Edit details</Link>
        </div>
        <p className="text-xs text-mist">While Stripe is in test mode, pay with card 4242 4242 4242 4242, any future date and any CVC.</p>
      </div>
    );
  }

  const showProgress = running || Object.values(progress).some((s) => s !== 'todo');

  return (
    <form className="mx-auto max-w-3xl space-y-6" onSubmit={(e) => void submit(e)} noValidate>
      <PageHeader eyebrow="Products" title="Add a product" description="Three steps. When you publish, you get the payment link for your sales page.">
        <Link className="btn-ghost btn-sm" to="/admin/products/new/advanced">Advanced editor</Link>
      </PageHeader>

      <section className="card space-y-4 p-6" aria-labelledby="qp1">
        <div id="qp1"><StepHeading n={1} title="Product details" hint="What you're selling." /></div>
        <Field label="Product name" htmlFor="qp-name" error={errors.name}>
          <input id="qp-name" className="input" value={name} onChange={(e) => { setName(e.target.value); clear('name'); }} maxLength={160} aria-invalid={Boolean(errors.name) || undefined} />
        </Field>
        <Field label="What does the customer get?" htmlFor="qp-description" error={errors.description} hint="One or two sentences. Shown on the marketplace and checkout page.">
          <textarea id="qp-description" className="input min-h-[96px]" value={description} onChange={(e) => { setDescription(e.target.value); clear('description'); }} maxLength={2000} aria-invalid={Boolean(errors.description) || undefined} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Category" htmlFor="qp-category" error={errors.category}>
            <select id="qp-category" className="input" value={categoryId} onChange={(e) => { setCategoryId(e.target.value); clear('category'); }}>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label="Cover image" htmlFor="qp-cover" error={errors.cover} hint={uploaded.cover ? 'Uploaded.' : 'PNG, JPG or WebP. A portrait cover looks best.'}>
            <input id="qp-cover" type="file" className="input py-2" accept={accept('product_image')} disabled={Boolean(uploaded.cover)} onChange={(e) => { setCover(e.target.files?.[0] ?? null); clear('cover'); }} />
          </Field>
        </div>
      </section>

      <section className="card space-y-4 p-6" aria-labelledby="qp2">
        <div id="qp2"><StepHeading n={2} title="Upload the product" hint="The file buyers download right after paying." /></div>
        <Field label="Product file" htmlFor="qp-file" error={errors.file} hint={uploaded.file ? 'Uploaded.' : 'PDF, ZIP, EPUB, DOCX, XLSX, PPTX, MP3 or MP4. Stored privately; only paying customers can download it.'}>
          <input id="qp-file" type="file" className="input py-2" accept={accept('deliverable')} disabled={Boolean(uploaded.file)} onChange={(e) => { setFile(e.target.files?.[0] ?? null); clear('file'); }} />
        </Field>
        {file && !uploaded.file && <p className="text-xs text-mist">{file.name} · {formatBytes(file.size)}</p>}
      </section>

      <section className="card space-y-4 p-6" aria-labelledby="qp3">
        <div id="qp3"><StepHeading n={3} title="Price & publish" hint="Set the price and commission, then publish to get your payment link." /></div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Price (USD)" htmlFor="qp-price" error={errors.price}>
            <input id="qp-price" className="input" inputMode="decimal" placeholder="97.00" value={price} onChange={(e) => { setPrice(e.target.value); clear('price'); }} aria-invalid={Boolean(errors.price) || undefined} />
          </Field>
          <Field label="Affiliate commission (%)" htmlFor="qp-commission" error={errors.commission}>
            <input id="qp-commission" className="input" inputMode="decimal" value={commission} onChange={(e) => { setCommission(e.target.value); clear('commission'); }} aria-invalid={Boolean(errors.commission) || undefined} />
          </Field>
        </div>
        <p className="rounded-xl bg-accent/10 px-4 py-3 text-sm text-white" role="status">
          {perSale != null && perSale > 0 ? <>Affiliates earn <strong>{formatMoney(perSale)}</strong> on each {formatMoney(priceCents ?? 0)} sale.</> : 'Enter a price and commission to see what affiliates earn per sale.'}
        </p>
        <Field label="Your sales page (optional)" htmlFor="qp-sales" error={errors.sales} hint="Where affiliate links send visitors. Leave empty to use a simple hosted page.">
          <input id="qp-sales" className="input" inputMode="url" placeholder="https://yourproduct.com" value={salesPageUrl} onChange={(e) => { setSalesPageUrl(e.target.value); clear('sales'); }} aria-invalid={Boolean(errors.sales) || undefined} />
        </Field>

        {showProgress && (
          <ul className="space-y-1.5 rounded-xl border border-line p-4 text-sm" aria-live="polite">
            {(Object.keys(PROGRESS_LABELS) as ProgressKey[]).map((k) => (
              <li key={k} className="flex items-center gap-2">
                <Icon name={progress[k] === 'done' ? 'check' : progress[k] === 'error' ? 'x' : progress[k] === 'doing' ? 'refresh' : 'clock'}
                  className={`h-4 w-4 ${progress[k] === 'done' ? 'text-emerald-500' : progress[k] === 'error' ? 'text-red-500' : progress[k] === 'doing' ? 'animate-spin text-glow' : 'text-mist'}`} />
                <span className={progress[k] === 'todo' ? 'text-mist' : 'text-white'}>{PROGRESS_LABELS[k]}{k === 'file' && progress.file === 'doing' ? ` · ${filePct}%` : ''}</span>
              </li>
            ))}
          </ul>
        )}
        {formError && <Alert kind="error">{formError} Nothing you entered is lost; press the button again to retry.</Alert>}
        {failedChecks && (
          <Alert kind="warning">
            <p className="font-semibold">Saved as a draft. Before the payment link can go live:</p>
            <ul className="mt-2 list-disc space-y-1 pl-5">{failedChecks.map((c) => <li key={c.key}><strong>{CHECK_LABELS[c.key] ?? c.key}:</strong> {c.message}</li>)}</ul>
          </Alert>
        )}
        <button className="btn-primary w-full py-3.5 text-base" disabled={running} aria-busy={running}>
          {running ? 'Working…' : productId ? 'Try again' : 'Publish & get payment link'}
        </button>
      </section>
    </form>
  );
}
