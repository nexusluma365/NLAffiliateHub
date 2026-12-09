import { Alert, PageHeader, Spinner } from '../../components/ui';
import { formatMoney } from '../../lib/format';
import { FinanceBreakdown, useMetrics } from './AdminOverview';

export default function AdminAnalytics() {
  const { m, error } = useMetrics();
  return (
    <div className="space-y-8">
      <PageHeader title="Marketplace performance" />
      {error && <Alert kind="error">{error}</Alert>}
      {!m && !error && <Spinner />}
      {m && (
        <>
          <FinanceBreakdown m={m} />
          <div className="grid gap-6 lg:grid-cols-3">
            <Table title="Top products" head={['Product', 'Orders', 'Sales']} rows={m.top_products.map((p) => [p.name, p.orders, formatMoney(p.sales_cents)])} />
            <Table title="Top affiliates" head={['Affiliate', 'Sales', 'Referred', 'Commission']} rows={m.top_affiliates.map((a) => [`${a.public_id} ${a.full_name}`.trim(), a.conversions, formatMoney(a.sales_cents), formatMoney(a.commission_cents)])} />
            <Table title="Sales by category" head={['Category', 'Orders', 'Sales']} rows={m.sales_by_category.map((c) => [c.category, c.orders, formatMoney(c.sales_cents)])} />
          </div>
        </>
      )}
    </div>
  );
}

function Table({ title, head, rows }: { title: string; head: string[]; rows: (string | number)[][] }) {
  return (
    <section className="card">
      <h2 className="h2 mb-2">{title}</h2>
      {rows.length === 0 ? <p className="muted">No data yet.</p> : (
        <div className="table-wrap"><table className="table"><thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-line">{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody></table></div>
      )}
    </section>
  );
}
