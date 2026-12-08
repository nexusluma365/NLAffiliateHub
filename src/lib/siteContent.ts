import { useEffect, useState } from 'react';
import { DEFAULT_FAQ, DEFAULT_PROGRAM, mergeFaq, mergeProgram, type FaqItem, type ProgramCopy } from '../../shared/siteContent';
import { supabase } from './supabase';

let cache: Promise<{ faq: FaqItem[]; program: ProgramCopy }> | null = null;

function load() {
  cache ??= (async () => {
    const { data } = await supabase.from('platform_settings').select('key, value').in('key', ['public.faq', 'public.program']);
    const byKey = new Map((data ?? []).map((r) => [r.key as string, r.value as unknown]));
    return { faq: mergeFaq(byKey.get('public.faq')), program: mergeProgram(byKey.get('public.program')) };
  })().catch(() => ({ faq: DEFAULT_FAQ, program: DEFAULT_PROGRAM }));
  return cache;
}

/** Admin-editable public copy (Admin → Settings), falling back to safe defaults. */
export function useSiteContent() {
  const [content, setContent] = useState({ faq: DEFAULT_FAQ, program: DEFAULT_PROGRAM });
  useEffect(() => {
    let alive = true;
    void load().then((c) => alive && setContent(c));
    return () => {
      alive = false;
    };
  }, []);
  return content;
}

export function invalidateSiteContent() {
  cache = null;
}
