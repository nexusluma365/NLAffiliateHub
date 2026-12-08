import type { Session } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { supabase } from './supabase';

export interface ProfileRow {
  id: string;
  auth_user_id: string;
  full_name: string;
  email: string;
  role: 'affiliate' | 'admin' | 'customer';
  email_notifications?: boolean;
}

export interface AffiliateRow {
  id: string;
  user_id: string;
  status: 'pending' | 'active' | 'suspended' | 'rejected';
  rewardful_affiliate_id: string | null;
  rewardful_link_token: string | null;
  rewardful_campaign_id: string | null;
  website_url: string | null;
  promo_channel: string | null;
  payout_setup_status: 'unknown' | 'not_started' | 'complete';
  provisioning_status: 'not_started' | 'provisioned' | 'failed';
  last_provision_error: string | null;
  application_date: string;
  approved_at: string | null;
}

interface AuthState {
  loading: boolean;
  session: Session | null;
  profile: ProfileRow | null;
  affiliate: AffiliateRow | null;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<ProfileRow | null>(null);
  const [affiliate, setAffiliate] = useState<AffiliateRow | null>(null);

  const load = useCallback(async (s: Session | null) => {
    setSession(s);
    if (!s) {
      setProfile(null);
      setAffiliate(null);
      setLoading(false);
      return;
    }
    // RLS returns only the caller's own rows.
    const [{ data: p }, { data: a }] = await Promise.all([
      supabase.from('profiles').select('id, auth_user_id, full_name, email, role, email_notifications').eq('auth_user_id', s.user.id).maybeSingle(),
      supabase.from('affiliates').select('*').maybeSingle(),
    ]);
    setProfile((p as ProfileRow) ?? null);
    setAffiliate((a as AffiliateRow) ?? null);
    setLoading(false);
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => load(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => {
      void load(s);
    });
    return () => sub.subscription.unsubscribe();
  }, [load]);

  const value: AuthState = {
    loading,
    session,
    profile,
    affiliate,
    refresh: async () => {
      const { data } = await supabase.auth.getSession();
      await load(data.session);
    },
    signOut: async () => {
      await supabase.auth.signOut();
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}
