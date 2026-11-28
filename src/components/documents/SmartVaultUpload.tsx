import React, { useEffect, useState } from 'react';
import { apiClient } from '../../services/apiClient';
import { documentService } from '../../services/documentService';
import { documentKinds, maxDocumentBytes, maxDocuments, reviewedExtractionValues, type Extraction } from '../../lib/smartEmployeeDocuments';
import { EmployeeDocumentFilePreview } from '../employee/SmartEmployeeUpload';
import { dubaiDate } from '../../lib/documentCompliance';

const route = '/api/erp/smart-employee-documents';
const button = 'rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold disabled:opacity-50 dark:border-slate-700';
const manualKinds = ['visa', 'driving_license', 'labour_card', 'passport'];
type Employee = { id: string; name: string; code: string };
type Signed = { signature: string; digest: string; expires: number; extraction: Extraction };
type Match = Signed & { employee?: Employee; needsEvidence?: boolean; message?: string };
type Entry = {
  id: string; file: File; reviewed?: Match; employee?: Employee; proof?: File; signedProof?: Signed;
  passportChange?: boolean; approved?: boolean; message?: string;
  state: 'queued' | 'ready' | 'needs-proof' | 'saved' | 'retry-extract' | 'retry-save' | 'duplicate' | 'rejected';
};

function ManualVerification({ onSelect, disabled }: { onSelect: (employee: Employee) => void; disabled: boolean }) {
  const [query, setQuery] = useState('');
  const [candidates, setCandidates] = useState<Employee[]>([]);
  const [status, setStatus] = useState('');
  const [searching, setSearching] = useState(false);
  async function search() {
    setStatus('');
    setCandidates([]);
    setSearching(true);
    try {
      const matches = await documentService.searchEntities(query.trim(), 'Employee');
      setCandidates(matches.filter(row => row.type === 'Employee').map(row => ({ id: row.id, name: row.name, code: row.code })));
      if (!matches.length) setStatus('No employees found.');
    } catch {
      setStatus('Employee search is unavailable.');
    } finally {
      setSearching(false);
    }
  }
  return <div className="space-y-1">
    <form className="flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); void search(); }}>
      <input className="min-w-0 rounded border bg-transparent px-2 py-1 text-xs" aria-label="Employee name or code"
        placeholder="Employee name or code" value={query} onChange={event => setQuery(event.target.value)} />
      <button className={button} disabled={disabled || searching || query.trim().length < 2}>Find employee</button>
    </form>
    {status && <p role="status">{status}</p>}
    <div className="flex flex-wrap gap-1">
      {candidates.map(employee => <button key={employee.id} type="button" className={button} disabled={disabled}
        onClick={() => { onSelect(employee); setCandidates([]); }}>{employee.name} ({employee.code})</button>)}
    </div>
  </div>;
}

function signedDocument(review: Signed, evidenceOnly = false) {
  return { ...review, values: reviewedExtractionValues(review.extraction), evidenceOnly };
}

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

  function patch(id: string, update: Partial<Entry>) {
    setEntries(items => items.map(item => item.id === id ? { ...item, ...update } : item));
  }

  function addFiles(files: FileList) {
    const selected = Array.from(files);
    if (selected.length + entries.length > maxDocuments) { setError('Select up to six files per batch.'); return; }
    setError('');
    setEntries(current => [...current, ...selected.map(file => {
      const valid = ['application/pdf', 'image/jpeg', 'image/png'].includes(file.type) && file.size > 0 && file.size <= maxDocumentBytes;
      return { id: crypto.randomUUID(), file, state: valid ? 'queued' as const : 'rejected' as const,
        message: valid ? undefined : 'Select a PDF, JPG or PNG up to 10 MB.' };
    })]);
  }

  async function read(entry: Entry, manual = false) {
    const body = new FormData();
    body.append('file', entry.file);
    const result = await apiClient.upload<Match>(route + '/extract?vault=1' + (manual ? '&manual=1' : ''), body, () => {});
    const reviewed = result.data?.extraction ? result.data : undefined;
    patch(entry.id, {
      reviewed, employee: reviewed?.employee, approved: false, signedProof: undefined, proof: undefined, passportChange: false,
      state: reviewed ? (reviewed.employee ? 'ready' : 'needs-proof') : result.status === 409 ? 'duplicate' :
        result.status === 0 || result.status >= 500 || result.code === 'UPLOAD_INTERRUPTED' ? 'retry-extract' : 'rejected',
      message: reviewed?.message || result.error,
    });
  }

  function reviewBody(entry: Entry, save: boolean, signedProof = entry.signedProof) {
    const body = new FormData();
    const documents = [signedDocument(entry.reviewed!)];
    if (signedProof) documents.push(signedDocument(signedProof, true));
    if (save) {
      body.append('file', entry.file);
      if (signedProof && entry.proof) body.append('file', entry.proof);
    }
    body.append('review', JSON.stringify({
      requestId: entry.id, details: {}, documents,
      confirmVaultMatch: entry.approved === true, confirmPassportChange: entry.passportChange && entry.approved === true,
    }));
    return body;
  }

  async function verify(entry: Entry) {
    if (!entry.employee || !entry.proof) return;
    setRunning('Verifying Emirates ID');
    const employeeId = encodeURIComponent(entry.employee.id);
    try {
      const body = new FormData();
      body.append('file', entry.proof);
      const proof = await apiClient.upload<Signed>(route + '/extract?employeeId=' + employeeId, body, () => {});
      if (!proof.data) { patch(entry.id, { message: proof.error || 'Read the supporting scan again.' }); return; }
      const result = await apiClient.upload<{ ready: boolean; passportChange: boolean }>(
        route + '/review?vault=1&employeeId=' + employeeId, reviewBody(entry, false, proof.data), () => {});
      if (result.data?.ready) {
        patch(entry.id, { state: 'ready', signedProof: proof.data, passportChange: result.data.passportChange, message: undefined, approved: false });
      } else if (result.code === 'REVIEW_EXPIRED') {
        patch(entry.id, { state: 'retry-extract', approved: false, message: result.error });
      } else {
        patch(entry.id, { message: result.error || 'The original and supporting identity could not be verified.' });
      }
    } finally { setRunning(''); }
  }

  async function process(save: boolean) {
    const batch = entries.filter(entry => save
      ? entry.approved && entry.employee && (entry.state === 'ready' || entry.state === 'retry-save')
      : entry.state === 'queued' || entry.state === 'retry-extract');
    let saved = false;
    try {
      for (const [index, entry] of batch.entries()) {
        setRunning(`${save ? 'Saving' : 'Reading'} ${index + 1} of ${batch.length}`);
        if (!save) { await read(entry); continue; }
        const result = await apiClient.upload<{ employee: { id: string } }>(
          route + '/save?vault=1&employeeId=' + encodeURIComponent(entry.employee!.id), reviewBody(entry, true), () => {});
        const completed = result.data?.employee?.id === entry.employee!.id;
        saved ||= completed;
        const retryable = result.status === 0 || result.status >= 500 || result.code === 'UPLOAD_INTERRUPTED';
        const retryReview = ['REVIEW_EXPIRED', 'REVIEW_REQUIRED'].includes(result.code || '');
        const needsProof = result.code === 'IDENTITY_PROOF_REQUIRED';
        const duplicate = result.status === 409 && /already in the document history/i.test(result.error || '');
        patch(entry.id, {
          state: completed ? 'saved' : retryReview ? 'retry-extract' : retryable ? 'retry-save' : needsProof ? 'needs-proof' : duplicate ? 'duplicate' : 'rejected',
          approved: retryable,
          message: completed ? 'Saved to the employee vault.' : result.error || 'The save could not be verified.',
        });
      }
    } finally {
      setRunning('');
      if (saved) onSaved();
    }
  }

  const hasApproved = entries.some(e => e.approved && (e.state === 'ready' || e.state === 'retry-save'));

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
          const values = review ? reviewedExtractionValues(review.extraction) : {};
          const number = review?.extraction.kind === 'passport' ? values.passportNumber :
            review?.extraction.kind === 'emirates_id' ? values.emiratesId : values.number;
          const verified = ['ready', 'retry-save', 'saved'].includes(entry.state);
          return <li key={entry.id} className="space-y-2 py-3">
            <p className="break-all font-semibold">{entry.file.name}</p>
            {review && <>
              <div className="grid gap-1 text-xs sm:grid-cols-2">
                <p>Type: {documentKinds[review.extraction.kind]}</p><p>Document number: {number || 'Unreadable'}</p>
                <p>Employee: {entry.employee ? `${entry.employee.name} (${entry.employee.code})` : 'Awaiting selection'}</p>
                <p>Expiry: {values.expiryDate || 'Unknown'} {values.expiryDate && values.expiryDate < dubaiDate() && '(expired)'}</p>
                <p>Identity: {verified ? 'Verified' : 'Unverified'}</p>
                <p>Duplicate check: {entry.state === 'duplicate' ? 'Duplicate found' : 'Clear at scan'}</p>
              </div>
              <div className="text-xs"><EmployeeDocumentFilePreview file={entry.file} /></div>
            </>}
            {!review && entry.state === 'duplicate' && <p className="text-xs">Duplicate check: Duplicate found</p>}
            {entry.message && <p className="text-xs text-slate-600 dark:text-slate-300">{entry.message}</p>}
            {entry.state === 'needs-proof' && <>
              <p className="text-xs">Select the employee and provide a separate Emirates ID scan. The supporting scan will be used for verification only.</p>
              <ManualVerification disabled={Boolean(running)} onSelect={employee =>
                patch(entry.id, { employee, proof: undefined, signedProof: undefined, message: undefined, approved: false })} />
              {entry.employee && <div className="flex flex-wrap items-center gap-2 text-xs">
                <label>Supporting Emirates ID <input key={entry.employee.id} className="max-w-full" type="file"
                  accept="application/pdf,image/jpeg,image/png" disabled={Boolean(running)}
                  onChange={event => patch(entry.id, { proof: event.target.files?.[0], signedProof: undefined, approved: false })} /></label>
                <button type="button" className={button} disabled={Boolean(running) || !entry.proof}
                  onClick={() => void verify(entry)}>Verify employee and documents</button>
              </div>}
            </>}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {(entry.state === 'ready' || entry.state === 'retry-save') && <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={Boolean(entry.approved)} disabled={Boolean(running)}
                  onChange={event => patch(entry.id, { approved: event.target.checked })} />
                {entry.passportChange ? `Confirm changing the passport number to ${number} and approve this file` : 'Approve this employee and document match'}
              </label>}
              {entry.state === 'ready' && !review?.needsEvidence && review && manualKinds.includes(review.extraction.kind) && <button type="button"
                className={button} disabled={Boolean(running)} onClick={async () => {
                  setRunning('Reading original for manual verification');
                  try { await read(entry, true); } finally { setRunning(''); }
                }}>Choose another employee</button>}
              {entry.state !== 'saved' && <button type="button" className={button} disabled={Boolean(running)}
                aria-label={`Reject ${entry.file.name}`} onClick={() => setEntries(items => items.filter(item => item.id !== entry.id))}>Reject file</button>}
            </div>
          </li>;
        })}
      </ul>
      {running && <p role="status">{running}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={Boolean(running) || !entries.some(e => e.state === 'queued' || e.state === 'retry-extract')}
          onClick={() => void process(false)}>Read files</button>
        <button type="button" className="rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
          disabled={Boolean(running) || !hasApproved} onClick={() => void process(true)}>Save approved files</button>
        {entries.some(e => e.state === 'saved') && <button type="button" className={button} disabled={Boolean(running)}
          onClick={() => setEntries(items => items.filter(item => item.state !== 'saved'))}>Clear saved files</button>}
      </div>
    </>}
  </section>;
}
