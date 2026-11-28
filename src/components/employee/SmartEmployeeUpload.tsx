import React, { useEffect, useState } from 'react';
import { FileUp, Loader2, X } from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import { masterEmployeeService } from '../../services/masterEmployeeService';
import { STANDARD_DESIGNATIONS } from '../../lib/designations';
import type { DbEmployeeMaster } from '../../types/database';
import {
  dateFields, documentFields, documentKinds, employeeStates, identityFields, reviewedExtractionValues, type IdentityField,
  maxDocumentBytes, maxDocuments, type Extraction, type Field, type Values,
} from '../../lib/smartEmployeeDocuments';

const endpoint = '/api/erp/smart-employee-documents';
const inputStyle = 'w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800';
const primaryStyle = 'rounded bg-blue-600 px-3 py-1.5 font-semibold text-white hover:bg-blue-700 disabled:opacity-50';
const secondaryStyle = 'rounded border border-slate-300 px-3 py-1.5 font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800 disabled:opacity-50';
const initialDetails = { designation: '', state: '', branchId: '', contractorType: '', vendorName: '', joiningDate: '', mobile: '' };
type Options = {
  enabled: boolean;
  branches?: { id: string; name: string }[];
  contractors?: { name: string; requires_vendor_company: boolean }[];
};
type Review = { extraction: Extraction; signature: string; expires: number; digest: string; values: Values; evidenceOnly?: boolean };
type Upload = { file: File; review?: Review; error?: string };

export function EmployeeDocumentFilePreview({ file }: { file: File }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);
  return (
    <details className="text-blue-700 dark:text-blue-300">
      <summary className="cursor-pointer">Preview original</summary>
      {url && (file.type === 'application/pdf'
        ? <a className="block py-2 underline" href={url} target="_blank" rel="noopener noreferrer">Open original PDF</a>
        : <img className="mt-2 max-h-48 rounded object-contain" src={url} alt="Original document" />)}
    </details>
  );
}

export function SmartEmployeeUpload({ employeeId, onSaved, onManual, onClose }: {
  employeeId?: string;
  onSaved: (employee: DbEmployeeMaster) => void;
  onManual?: () => void;
  onClose?: () => void;
}) {
  const suffix = employeeId ? `?employeeId=${encodeURIComponent(employeeId)}` : '';
  const [options, setOptions] = useState<Options | null>(null);
  const [designations, setDesignations] = useState<string[]>([]);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [details, setDetails] = useState(initialDetails);
  const [status, setStatus] = useState('');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [passportChange, setPassportChange] = useState(false);
  const [confirmPassportChange, setConfirmPassportChange] = useState(false);
  const [requestId] = useState(() => crypto.randomUUID());
  const [checkingOptions, setCheckingOptions] = useState(true);
  const busy = Boolean(status);

  useEffect(() => {
    let active = true;
    apiClient.get<Options>(endpoint + suffix).then(result => {
      if (!active) return;
      setOptions(result.data || null);
      setError(result.error || '');
      setCheckingOptions(false);
    });
    if (!employeeId) {
      masterEmployeeService.getDesignations().then(items => {
        if (active) setDesignations([...new Set([...items.map(item => item.name), ...STANDARD_DESIGNATIONS])]);
      });
    }
    return () => { active = false; };
  }, [employeeId, suffix]);

  function selectFiles(files: FileList | File[]) {
    setError('');
    setReady(false);
    const selected = Array.from(files);
    if (uploads.length + selected.length > maxDocuments) {
      setError('Select up to six documents.');
      return;
    }
    if (selected.some(file => !['application/pdf', 'image/jpeg', 'image/png'].includes(file.type) || !file.size || file.size > maxDocumentBytes)) {
      setError('Select PDF, JPG or PNG files up to 10 MB each.');
      return;
    }
    if ([...uploads.map(item => item.file), ...selected].reduce((sum, file) => sum + file.size, 0) > 20 * 1024 * 1024) {
      setError('The combined upload must be under 20 MB.');
      return;
    }
    setUploads(current => [...current, ...selected.map(file => ({ file }))]);
  }

  async function extract(refresh = false) {
    setError('');
    setReady(false);
    const next = [...uploads];
    setProgress(0);
    setStatus('Reading documents');
    try {
      for (const [index, item] of next.entries()) {
        if (refresh || !item.review || item.review.expires < Date.now()) {
          const body = new FormData();
          body.append('file', item.file);
          setStatus(`Uploading and reading document ${index + 1} of ${next.length}`);
          const result = await apiClient.upload<Omit<Review, 'values'>>(endpoint + '/extract' + suffix, body,
            uploaded => setProgress((index + uploaded) / next.length));
          if (result.data?.extraction) {
            const review = { ...result.data, values: reviewedExtractionValues(result.data.extraction) };
            next[index] = { file: item.file, review };
          } else {
            next[index] = { file: item.file, error: result.error || 'Could not read this document.' };
          }
          setUploads([...next]);
        }
        setProgress((index + 1) / next.length);
      }
    } finally {
      setStatus('');
    }
  }

  async function submit(save: boolean) {
    setError('');
    setStatus(save ? 'Uploading originals and saving records' : 'Checking employee identity and duplicates');
    setProgress(0);
    try {
      const body = new FormData();
      body.append('review', JSON.stringify({ requestId, details: { ...details, fullName: verifiedName }, confirmPassportChange, documents: uploads.map(item => item.review) }));
      if (save) uploads.forEach(item => body.append('file', item.file));
      type SaveResult = { ready?: boolean; employee?: DbEmployeeMaster; passportChange?: boolean };
      const result = save
        ? await apiClient.upload<SaveResult>(endpoint + '/save' + suffix, body, setProgress)
        : await apiClient.post<SaveResult>(endpoint + '/review' + suffix, body);
      if (result.error) {
        setError(result.error);
        if (['REVIEW_EXPIRED', 'REVIEW_REQUIRED', 'IDENTITY_PROOF_REQUIRED'].includes(result.code || '')) {
          setReady(false);
          setConfirmPassportChange(false);
        }
      }
      else if (save && result.data?.employee) onSaved(result.data.employee);
      else if (save) setError('The saved employee is unavailable. Open the employee list to verify the result.');
      else if (result.data?.ready) {
        setPassportChange(Boolean(result.data.passportChange));
        setConfirmPassportChange(false);
        setReady(true);
      }
      else setError('Review unavailable. Please retry.');
    } finally {
      setStatus('');
    }
  }

  function updateDetail(field: keyof typeof details, value: string) {
    setDetails(current => ({ ...current, [field]: value, ...(field === 'contractorType' ? { vendorName: '' } : {}) }));
    setReady(false);
  }

  const vendorRequired = options?.contractors?.find(option => option.name === details.contractorType)?.requires_vendor_company;
  const verifiedName = uploads.find(item => item.review?.values.fullName)?.review?.values.fullName;
  const detailsComplete = employeeId || (verifiedName && details.designation && details.state && details.branchId &&
    details.contractorType && (!vendorRequired || details.vendorName.trim()));
  const allReviewed = uploads.length > 0 && uploads.every(item => item.review);
  const selectors = [
    { key: 'designation', label: 'Designation', values: designations.map(name => ({ value: name, label: name })) },
    { key: 'state', label: 'State / emirate', values: employeeStates.map(name => ({ value: name, label: name })) },
    { key: 'branchId', label: 'Branch', values: (options?.branches || []).map(branch => ({ value: branch.id, label: branch.name })) },
    { key: 'contractorType', label: 'Visa / contractor type', values: (options?.contractors || []).map(option => ({ value: option.name, label: option.name })) },
  ] as const;

  return (
    <section aria-label="Smart Document Upload" className="space-y-3 rounded-lg border border-slate-200 bg-white p-4 text-xs text-slate-800 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="inline-flex items-center gap-2 text-sm font-semibold"><FileUp size={16} /> Smart Document Upload</h2>
        {onManual && <button type="button" className={secondaryStyle} disabled={busy} onClick={onManual}>Enter details manually</button>}
        {onClose && <button type="button" className={secondaryStyle} disabled={busy} onClick={onClose}>Close</button>}
      </div>
      {checkingOptions && <p role="status">Checking upload availability…</p>}
      {!checkingOptions && !options?.enabled && !error && <p>Smart Upload is awaiting administrator configuration.</p>}
      {error && <p role="alert" className="rounded bg-red-50 p-2 text-red-800 dark:bg-red-950/40 dark:text-red-300">{error}</p>}
      {options?.enabled && <>
        <label className="block cursor-pointer rounded border border-dashed border-slate-300 p-3 dark:border-slate-600"
          onDragOver={event => event.preventDefault()}
          onDrop={event => { event.preventDefault(); if (!busy) selectFiles(event.dataTransfer.files); }}>
          <span className="block font-medium">Drop files here or choose documents</span>
          <span className="my-1 block text-slate-600 dark:text-slate-400">PDF, JPG or PNG · Up to 6 files · 10 MB per file · 20 MB total</span>
          <input type="file" className="max-w-full" multiple accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png" disabled={busy}
            onChange={event => { if (event.target.files) selectFiles(event.target.files); event.target.value = ''; }} />
        </label>
        {!employeeId && <>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {selectors.map(({ key, label, values }) => <label key={key} className="space-y-1">
              <span className="font-medium">{label}</span>
              <select className={inputStyle} value={details[key]} disabled={busy} onChange={event => updateDetail(key, event.target.value)}>
                <option value="">Select {label.toLowerCase()}</option>
                {values.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>)}
            {vendorRequired && <label className="space-y-1"><span className="font-medium">Contractor company</span>
              <input className={inputStyle} value={details.vendorName} disabled={busy} maxLength={100} onChange={event => updateDetail('vendorName', event.target.value)} />
            </label>}
          </div>
          <details>
            <summary className="cursor-pointer font-medium">Advanced Details</summary>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <label className="space-y-1"><span>Joining date</span><input type="date" className={inputStyle} value={details.joiningDate} disabled={busy}
                onChange={event => updateDetail('joiningDate', event.target.value)} /></label>
              <label className="space-y-1"><span>Mobile number</span><input type="tel" className={inputStyle} value={details.mobile} disabled={busy}
                onChange={event => updateDetail('mobile', event.target.value)} /></label>
            </div>
          </details>
        </>}
        {uploads.some(item => item.review) && <p className="text-slate-600 dark:text-slate-400">
          Identity fields come from the scans. To correct an identity value, upload a clearer original and read it again.
        </p>}
        {uploads.map(({ file, review, error: fileError }, index) => (
          <div key={`${file.name}-${file.lastModified}-${index}`} className="space-y-2 rounded border border-slate-200 p-2.5 dark:border-slate-800">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="break-all font-medium">{file.name}</p>
                {review && <p>{documentKinds[review.extraction.kind]}{review.extraction.side === 'unspecified' ? '' : ` · ${review.extraction.side}`}</p>}
              </div>
              <button type="button" disabled={busy} aria-label={`Remove ${file.name}`} onClick={() => {
                setUploads(items => items.filter((_, i) => i !== index));
                setReady(false);
              }}><X size={16} /></button>
            </div>
            <EmployeeDocumentFilePreview file={file} />
            {employeeId && review && <label className="flex items-center gap-2">
              <input type="checkbox" checked={Boolean(review.evidenceOnly)} disabled={busy} onChange={event => {
                const evidenceOnly = event.target.checked;
                setUploads(items => items.map((item, i) => i === index
                  ? { ...item, review: { ...review, evidenceOnly } } : item));
                setReady(false);
              }} />
              Use only to verify identity
            </label>}
            {fileError && <p role="alert" className="text-red-700 dark:text-red-300">{fileError}</p>}
            {review && <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {(Object.entries(documentFields) as [Field, string][]).filter(([field]) =>
                field !== 'number' || !['emirates_id', 'passport'].includes(review.extraction.kind)).map(([field, label]) => {
                const confidence = review.extraction.fields[field]?.confidence;
                const readOnly = identityFields.includes(field as IdentityField);
                return <label key={field} className="space-y-1">
                  <span className="block">{label} <span className="text-slate-500 dark:text-slate-400">· {readOnly && confidence === 'low' ? 'Rescan required' : confidence || 'Missing'}</span></span>
                  <input className={inputStyle} type={dateFields.includes(field) ? 'date' : 'text'} value={review.values[field] || ''} readOnly={readOnly}
                    disabled={busy} onChange={event => {
                      const value = event.target.value;
                      setUploads(items => items.map((item, i) => i === index
                        ? { ...item, review: { ...review, values: { ...review.values, [field]: value } } } : item));
                      setReady(false);
                    }} />
                </label>;
              })}
            </div>}
          </div>
        ))}
        {status && <div role="status" className="flex flex-wrap items-center gap-2">
          <Loader2 size={14} className="animate-spin" /> {status}
          <progress aria-label={status} {...(status.toLowerCase().includes('reading') || status.startsWith('Uploading originals') ? { value: progress, max: 1 } : {})} />
        </div>}
        {ready && <p role="status">Identity and duplicate checks passed. Confirm the details and originals above before saving.</p>}
        {employeeId && !ready && uploads.some(item => item.review?.extraction.kind === 'passport') && (
          <p className="text-xs text-slate-500">For a changed passport number, add a separate Emirates ID scan and mark it “Use only to verify identity”.</p>
        )}
        {ready && passportChange && <label className="flex items-center gap-2">
          <input type="checkbox" checked={confirmPassportChange} disabled={busy} onChange={event => setConfirmPassportChange(event.target.checked)} />
          Confirm updating the employee's passport number to the number reviewed above.
        </label>}
        <div className="flex flex-wrap gap-2">
          {!!uploads.length && <button type="button" className={secondaryStyle} disabled={busy} onClick={() => extract(allReviewed)}>
            {allReviewed ? 'Run extraction again' : uploads.some(item => item.error) ? 'Retry unread files' : 'Read documents'}
          </button>}
          {allReviewed && !ready && <button type="button" className={primaryStyle} disabled={busy || !detailsComplete}
            onClick={() => submit(false)}>Check and review</button>}
          {ready && <button type="button" className={primaryStyle} disabled={busy || (passportChange && !confirmPassportChange)}
            onClick={() => submit(true)}>{employeeId ? 'Save documents' : 'Save Employee'}</button>}
        </div>
      </>}
    </section>
  );
}
