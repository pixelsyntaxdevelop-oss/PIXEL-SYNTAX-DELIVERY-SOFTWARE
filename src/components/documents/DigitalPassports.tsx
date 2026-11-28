import React, { useMemo, useState } from 'react';
import { documentService } from '../../services/documentService';
import { dubaiDate, isPassportDocument, passportExpiryStatus, type PassportExpiryFilter } from '../../lib/documentCompliance';
import type { DbEntityDocument } from '../../types/database';
import { DocumentPreviewModal } from './DocumentPreviewModal';
import { DocumentVersionHistoryModal } from './DocumentVersionHistoryModal';
import { SmartEmployeeUpload } from '../employee/SmartEmployeeUpload';

type Employee = { id: string; full_name: string; employee_code: string; passport_number?: string | null; passport_expiry?: string | null };
const labels: Record<PassportExpiryFilter, string> = {
  all: 'All passports', missing: 'Missing passport number', unknown: 'Unknown expiry',
  expired: 'Expired', due: 'Due within 30 days', valid: 'Valid beyond 30 days',
};
const control = 'rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs dark:border-slate-700';

export function DigitalPassports({ employees, onSaved }: { employees: Employee[]; onSaved: () => void }) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<PassportExpiryFilter>('all');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Employee | null>(null);
  const [documents, setDocuments] = useState<DbEntityDocument[]>([]);
  const [view, setView] = useState<{ document: DbEntityDocument; history: boolean } | null>(null);
  const [renewal, setRenewal] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const today = dubaiDate();
  const records = useMemo(() => employees.map(employee => ({
    ...employee, expiry: passportExpiryStatus(employee.passport_number, employee.passport_expiry, today),
  })).sort((a, b) => a.full_name.localeCompare(b.full_name) || a.id.localeCompare(b.id)), [employees, today]);
  const query = search.trim().toLowerCase();
  const matching = records.filter(record => (filter === 'all' || filter === record.expiry) &&
    [record.full_name, record.employee_code, record.passport_number].some(value => (value || '').toLowerCase().includes(query)));
  const size = 25;
  const currentPage = Math.min(page, Math.max(1, Math.ceil(matching.length / size)));

  async function open(employee: Employee) {
    setSelected(employee);
    setDocuments([]);
    setRenewal(false);
    setLoading(true);
    setError('');
    try {
      const [result, catalog] = await Promise.all([
        documentService.getDocuments({ entityType: 'Employee', entityId: employee.id, pageSize: 500 }),
        documentService.getDocumentTypes('EMPLOYEE'),
      ]);
      setDocuments(result.documents.filter(document => isPassportDocument(document, catalog)));
      if (result.totalPages > 1) setError('Only the first 500 employee documents are shown.');
    } catch {
      setError('Passport files could not be loaded. Check your document permissions and retry.');
    } finally {
      setLoading(false);
    }
  }

  return <section className="space-y-3 rounded-xl border border-slate-300 bg-white p-4 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
    <h2 className="font-bold">Digital passports</h2>
    <div className="flex flex-wrap gap-2">
      {(['missing', 'expired', 'due'] as const).map(key => <button type="button" key={key} className={control}
        aria-pressed={filter === key} onClick={() => { setFilter(filter === key ? 'all' : key); setPage(1); }}>
        {labels[key]} ({records.filter(record => record.expiry === key).length})
      </button>)}
    </div>
    <div className="flex flex-wrap gap-2">
      <input type="search" aria-label="Search digital passports" placeholder="Employee, code or passport number"
        className={control + ' bg-transparent'} value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} />
      <select aria-label="Passport expiry filter" className={control + ' bg-white dark:bg-slate-900'} value={filter}
        onChange={event => { setFilter(event.target.value as PassportExpiryFilter); setPage(1); }}>
        {Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
    </div>
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs">
        <thead><tr><th scope="col" className="p-2">Employee</th><th scope="col" className="p-2">Passport</th>
          <th scope="col" className="p-2">Expiry</th><th scope="col" className="p-2">Status</th><th scope="col" className="p-2">Documents</th></tr></thead>
        <tbody className="divide-y divide-slate-200 dark:divide-slate-700">
          {matching.slice((currentPage - 1) * size, currentPage * size).map(employee => <tr key={employee.id}>
            <td className="p-2">{employee.full_name}<span className="ml-1 text-slate-500">{employee.employee_code}</span></td>
            <td className="p-2">{employee.expiry === 'missing' ? '—' : employee.passport_number}</td>
            <td className="p-2">{employee.passport_expiry || '—'}</td>
            <td className={`p-2 ${employee.expiry === 'expired' ? 'font-semibold text-rose-600' : employee.expiry === 'due' ? 'font-semibold text-amber-700 dark:text-amber-300' : ''}`}>
              {labels[employee.expiry]}
            </td>
            <td className="p-2"><button type="button" className={control} disabled={loading} onClick={() => void open(employee)}>
              Passport files
            </button></td>
          </tr>)}
        </tbody>
      </table>
      {!matching.length && <p className="p-2 text-slate-500">No employees match the filters.</p>}
    </div>
    {matching.length > size && <div className="flex items-center gap-2 text-xs">
      <button type="button" className={control} disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>Previous</button>
      <span>Page {currentPage} of {Math.ceil(matching.length / size)}</span>
      <button type="button" className={control} disabled={currentPage * size >= matching.length} onClick={() => setPage(currentPage + 1)}>Next</button>
    </div>}
    {selected && <section className="space-y-2 rounded-lg border border-slate-300 p-3 dark:border-slate-700">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{selected.full_name} · Passport files</h3>
        <button type="button" className={control} disabled={loading || renewal} onClick={() => setSelected(null)}>Close files</button>
      </div>
      {loading && <p role="status">Loading passport files…</p>}
      {error && <p role="alert" className="text-rose-600">{error}</p>}
      {!loading && !error && !documents.length && <p>No digital passport file in the vault.</p>}
      {documents.map(document => <div key={document.id} className="flex flex-wrap items-center gap-2">
        <span className="break-all">{document.current_file_name || document.document_type_name}</span>
        <button type="button" className={control} onClick={() => setView({ document, history: false })}>Preview</button>
        <button type="button" className={control} onClick={() => setView({ document, history: true })}>Renewal history</button>
      </div>)}
      {!renewal && <button type="button" className={control} disabled={loading} onClick={() => setRenewal(true)}>Smart renew passport</button>}
      {renewal && <SmartEmployeeUpload employeeId={selected.id} onClose={() => setRenewal(false)} onSaved={() => {
        onSaved();
        void open(selected);
      }} />}
    </section>}
    <DocumentPreviewModal isOpen={Boolean(view && !view.history)} document={view?.document || null} onClose={() => setView(null)} />
    <DocumentVersionHistoryModal isOpen={Boolean(view?.history)} document={view?.document || null} onClose={() => setView(null)} />
  </section>;
}
