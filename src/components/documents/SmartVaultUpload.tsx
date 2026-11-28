import React, { useEffect, useState } from 'react';
import { apiClient } from '../../services/apiClient';
import { documentKinds, maxDocumentBytes, maxDocuments, reviewedExtractionValues, type Extraction } from '../../lib/smartEmployeeDocuments';
import { EmployeeDocumentFilePreview } from '../employee/SmartEmployeeUpload';
import { dubaiDate } from '../../lib/documentCompliance';

const route = '/api/erp/smart-employee-documents';
const button = 'rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold disabled:opacity-50 dark:border-slate-700';
type Match = { signature: string; digest: string; expires: number; extraction: Extraction; employee: { id: string; name: string; code: string } };
type Entry = { id: string; file: File; reviewed?: Match; state: 'queued' | 'ready' | 'saved' | 'retry-extract' | 'retry-save' | 'rejected'; message?: string };

export function SmartVaultUpload({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const [running, setRunning] = useState('');
  const [entries, setEntries] = useState<Entry[]>([]);

  useEffect(() => {
    let active = true;
    void apiClient.get<{ enabled: boolean }>(route + '?vault=1').then(result => {
      if (!active) return;
      setEnabled(Boolean(result.data?.enabled));
      if (result.error) setError(result.error);
    });
    return () => { active = false; };
  }, []);

  function addFiles(files: FileList) {
    if (files.length + entries.length > maxDocuments) { setError('Select up to six files per batch.'); return; }
    setError('');
    setEntries(current => [...current, ...Array.from(files, file => {
      const valid = ['application/pdf', 'image/jpeg', 'image/png'].includes(file.type) && file.size > 0 && file.size <= maxDocumentBytes;
      return { id: crypto.randomUUID(), file, state: valid ? 'queued' as const : 'rejected' as const,
        message: valid ? undefined : 'Select a PDF, JPG or PNG up to 10 MB.' };
    })]);
  }

  async function process(save: boolean) {
    const batch = entries.filter(entry => save ? entry.state === 'ready' || entry.state === 'retry-save' :
      entry.state === 'queued' || entry.state === 'retry-extract');
    let saved = false;
    try {
      for (const [index, entry] of batch.entries()) {
        setRunning(`${save ? 'Saving' : 'Reading'} ${index + 1} of ${batch.length}`);
        const body = new FormData();
        body.append('file', entry.file);
        const reviewed = entry.reviewed;
        if (save && reviewed) {
          body.append('review', JSON.stringify({
            requestId: entry.id, details: {}, documents: [{ ...reviewed, values: reviewedExtractionValues(reviewed.extraction) }],
          }));
        }
        const endpoint = save && reviewed ? route + '/save?employeeId=' + encodeURIComponent(reviewed.employee.id) : route + '/extract?vault=1';
        const result = await apiClient.upload<Match | { employee: object }>(endpoint, body, () => {});
        const data = result.data;
        const matched = !save && data && 'extraction' in data ? data : undefined;
        const completed = Boolean(save && data?.employee);
        saved ||= completed;
        const retryable = result.status === 0 || result.status >= 500;
        setEntries(current => current.map(value => value.id !== entry.id ? value : {
          ...value, reviewed: matched || value.reviewed,
          state: completed ? 'saved' : matched ? 'ready' : retryable ? (save ? 'retry-save' : 'retry-extract') : 'rejected',
          message: completed ? 'Saved to the employee vault.' : matched ? undefined : result.error || 'The result could not be verified.',
        }));
      }
    } finally {
      setRunning('');
      if (saved) onSaved();
    }
  }

  return <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-sm dark:border-slate-700 dark:bg-slate-900">
    <div className="flex items-center justify-between gap-3">
      <h3 className="font-bold">Smart bulk upload</h3>
      <button type="button" className={button} onClick={onClose} disabled={Boolean(running)}>Close</button>
    </div>
    {enabled === null && <p role="status">Checking Smart Upload availability…</p>}
    {error && <p role="alert" className="text-rose-600">{error}</p>}
    {enabled === false && !error && <p>Smart Upload is awaiting administrator configuration.</p>}
    {enabled && <>
      <label className="block rounded-lg border border-dashed border-slate-400 p-3">
        Choose employee documents
        <input className="mt-1 block max-w-full text-xs" type="file" multiple accept="application/pdf,image/jpeg,image/png"
          disabled={Boolean(running)} onChange={event => { if (event.target.files) addFiles(event.target.files); event.target.value = ''; }} />
      </label>
      <ul className="divide-y divide-slate-200 dark:divide-slate-700">
        {entries.map(entry => {
          const review = entry.reviewed;
          const expiry = review?.extraction.fields.expiryDate?.value;
          return <li key={entry.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
            <div className="min-w-0">
              <p className="break-all font-semibold">{entry.file.name}</p>
              {review && <p className="text-xs">{documentKinds[review.extraction.kind]} · {review.employee.name} ({review.employee.code}) · {expiry ? `Expires ${expiry}` : 'Expiry unknown'}</p>}
              {review && <div className="text-xs"><EmployeeDocumentFilePreview file={entry.file} /></div>}
              {expiry && expiry < dubaiDate() && <p className="text-xs text-amber-700 dark:text-amber-300">Already expired</p>}
              <p className={`text-xs ${entry.state === 'rejected' ? 'text-rose-600' : 'text-slate-500'}`}>
                {entry.message || (entry.state === 'ready' ? 'Verified employee. Review the match before saving.' : 'Waiting to be read.')}
              </p>
            </div>
            {entry.state !== 'saved' && <button type="button" className={button} disabled={Boolean(running)}
              aria-label={`Remove ${entry.file.name}`} onClick={() => setEntries(items => items.filter(item => item.id !== entry.id))}>Remove</button>}
          </li>;
        })}
      </ul>
      {running && <p role="status">{running}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={Boolean(running) || !entries.some(e => e.state === 'queued' || e.state === 'retry-extract')}
          onClick={() => void process(false)}>Read files</button>
        <button type="button" className="rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
          disabled={Boolean(running) || !entries.some(e => e.state === 'ready' || e.state === 'retry-save')}
          onClick={() => void process(true)}>Save verified files</button>
        {entries.some(e => e.state === 'saved') && <button type="button" className={button} disabled={Boolean(running)}
          onClick={() => setEntries(items => items.filter(item => item.state !== 'saved'))}>Clear saved files</button>}
      </div>
    </>}
  </section>;
}
