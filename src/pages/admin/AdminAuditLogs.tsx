import { useEffect, useState } from 'react';
import { PageHeader, Pagination, Spinner } from '../../components/ui';
import { formatDate } from '../../lib/format';
import { supabase } from '../../lib/supabase';

interface Row { id: string; actor_user_id: string | null; action: string; resource_type: string; resource_id: string | null; metadata: unknown; created_at: string }
const PAGE = 100;

export default function AdminAuditLogs() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [type, setType] = useState('');
  useEffect(() => {
    let q = supabase.from('audit_logs').select('*', { count: 'exact' }).order('created_at', { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
    if (type) q = q.eq('resource_type', type);
    q.then(({ data, count }) => { setRows((data as Row[]) ?? []); setTotal(count ?? 0); });
  }, [page, type]);
  return (
    <div>
      <PageHeader title="Audit logs" />
      <select className="input mb-4 w-56" aria-label="Resource type" value={type} onChange={(e) => { setType(e.target.value); setPage(1); }}>
        <option value="">All resources</option>
        {['products', 'product_licenses', 'product_assets', 'affiliates', 'affiliate_products', 'profiles', 'platform_settings', 'program_settings', 'commissions', 'payouts', 'system_alerts'].map((t) => <option key={t} value={t}>{t}</option>)}
      </select>
      {!rows ? <Spinner /> : (
        <>
          <div className="table-wrap"><table className="table">
            <thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Resource</th><th>Details</th></tr></thead>
            <tbody className="divide-y divide-line">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap">{formatDate(r.created_at)}</td>
                  <td className="font-mono text-xs">{r.actor_user_id?.slice(0, 8) ?? 'system'}</td>
                  <td>{r.action}</td>
                  <td>{r.resource_type}<div className="font-mono text-xs text-mist">{r.resource_id?.slice(0, 8)}</div></td>
                  <td><details><summary className="cursor-pointer text-xs">view</summary><pre className="max-w-md overflow-x-auto text-xs">{JSON.stringify(r.metadata, null, 2)}</pre></details></td>
                </tr>
              ))}
            </tbody>
          </table></div>
          <Pagination page={page} pageSize={PAGE} total={total} onPage={setPage} />
        </>
      )}
    </div>
  );
}
