import React, { useEffect, useState } from 'react';
import { apiClient } from '../../services/apiClient';

type Report = { rows: { id: string; name: string; code: string; missing: string[] }[]; total: number; pageSize: number; requiredTypes: number };

export function MissingEmployeeDocuments({ onClose, revision }: { onClose: () => void; revision: number }) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setReport(null);
    setError('');
    const params = new URLSearchParams({ page: String(page), search: query });
    void apiClient.get<Report>('/api/erp/documents/missing-employees?' + params).then(result => {
      if (!active) return;
      setReport(result.data || null);
      setError(result.error || '');
    });
    return () => { active = false; };
  }, [page, query, revision]);

  return <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-sm dark:border-slate-700 dark:bg-slate-900">
    <div className="flex items-center justify-between">
      <h3 className="font-bold">Missing employee documents</h3>
      <button type="button" className="text-xs underline" onClick={onClose}>Close report</button>
    </div>
    <form className="flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); setPage(1); setQuery(search.trim()); }}>
      <input className="rounded border border-slate-300 bg-transparent px-2 py-1" aria-label="Employee name or code"
        placeholder="Employee name or code" value={search} onChange={event => setSearch(event.target.value)} />
      <button className="rounded border px-3 py-1" type="submit">Search report</button>
    </form>
    {error ? <p role="alert" className="text-rose-600">{error}</p> : !report ? <p role="status">Loading report…</p> : <>
      <p className="text-xs text-slate-500">{report.requiredTypes
        ? `${report.total} employees missing at least one mandatory document`
        : 'No mandatory employee document types are configured.'}</p>
      {report.rows.length > 0 && <ul className="divide-y divide-slate-200 dark:divide-slate-700">
        {report.rows.map(row => <li key={row.id} className="py-2">
          <p className="font-semibold">{row.name} ({row.code})</p><p className="text-xs">{row.missing.join(', ')}</p>
        </li>)}
      </ul>}
      {(page > 1 || report.total > page * report.pageSize) && <div className="flex gap-3 text-xs">
        <button type="button" disabled={page <= 1} className="underline disabled:opacity-40" onClick={() => setPage(p => p - 1)}>Previous report page</button>
        <button type="button" disabled={report.total <= page * report.pageSize} className="underline disabled:opacity-40" onClick={() => setPage(p => p + 1)}>Next report page</button>
      </div>}
    </>}
  </section>;
}
