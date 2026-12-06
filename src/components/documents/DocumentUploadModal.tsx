import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileText, Search, Upload, X } from 'lucide-react';
import { documentService, EntitySearchResult } from '../../services/documentService';
import { clientStorageService, MAX_FILE_SIZE_BYTES } from '../../services/fileStorageService';
import { DbDocumentType, DbEntityDocument } from '../../types/database';
import { DocumentFilePreview } from './DocumentFilePreview';
import { folderHasSides, readFolderEids, folderSlotConflicts, folderMime, type FolderMatch } from './folderDocumentMatching';
import { createFolderReader } from './folderDocumentOCR';
import { requiresScannedExpiry, expiryStatusText } from './documentExpiry';
import { autoEmployeePortrait } from './autoEmployeePortrait';
import { masterEmployeeService } from '../../services/masterEmployeeService';
type FolderReviewItem = { file: File; label?: string; reason?: string; assigned: boolean; expiry?:string };

interface DocumentUploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  mode?: 'Employee' | 'Vehicle' | 'Company';
  onSuccess: (newDoc: any) => void;
  preselectedEntityType?: 'Employee' | 'Vehicle' | 'Company';
  preselectedEntityId?: string;
  preselectedEntityName?: string;
  preselectedEntityReferenceNumber?: string;
  lang?: 'EN' | 'AR';
}

const priority = ['dt_eid', 'dt_emirates_id', 'dt_passport', 'dt_labor', 'dt_visa', 'dt_dl', 'dt_license', 'dt_mulkiya'];
const hasSides = folderHasSides;
const slotOf = (doc: DbEntityDocument): 'pdf' | 'front' | 'back' => {
  const name = doc.current_file_name || '';
  if ((doc as any).current_mime_type === 'application/pdf' || /\.pdf$/i.test(name)) return 'pdf';
  return /^back__/.test(name) ? 'back' : 'front';
};
const labelFor = (type: DbDocumentType) => type.id === 'dt_mulkiya' ? 'Bike Mulkiya' : type.name;

export const DocumentUploadModal: React.FC<DocumentUploadModalProps> = ({
  isOpen, onClose, onSuccess, mode = 'Employee', preselectedEntityId, preselectedEntityName,
  preselectedEntityReferenceNumber,
}) => {
  const [types, setTypes] = useState<DbDocumentType[]>([]);
  const [employee, setEmployee] = useState<EntitySearchResult | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<EntitySearchResult[]>([]);
  const [docs, setDocs] = useState<DbEntityDocument[]>([]);
  const [files, setFiles] = useState<Record<string, File>>({});
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [expiryDates, setExpiryDates] = useState<Record<string, string>>({});
  const [expiryDirty, setExpiryDirty] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(false);
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [scanningFolder, setScanningFolder] = useState(false);
  const [folderReview, setFolderReview] = useState<FolderReviewItem[]>([]);
  const [docsReady, setDocsReady] = useState(false);
  const folderScanId = useRef(0);

  useEffect(() => {
    if (!isOpen) return;
    folderScanId.current++;
    setFiles({});
    setFolderReview([]);
    setScanningFolder(false);
    setDocsReady(false);
    setExpiryDates({});
    setExpiryDirty({});
    setError('');
    setProgress('');
    setEmployee(preselectedEntityId ? {
      id: preselectedEntityId, entityId: preselectedEntityId,
      name: preselectedEntityName || mode, code: preselectedEntityReferenceNumber,
      type: mode,
    } : null);
    setQuery('');
    let current = true;
    if (mode === 'Company' && !preselectedEntityId) {
      documentService.searchEntities('company', 'Company').then((found) => { if (current) { if (found.length === 1) setEmployee(found[0]); else setError('Company record could not be resolved.'); } }).catch((e) => { if (current) setError(e.message || 'Company could not load'); });
    }
    setLoading(true);
    documentService.getDocumentTypes()
      .then((all) => setTypes(all.filter((t) => t.is_active !== false &&
        (mode === 'Company' ? t.category === 'COMPANY' : mode === 'Vehicle' ? (t.category === 'VEHICLE' || t.id === 'dt_mulkiya') :
          ((t.category === 'EMPLOYEE' || t.category === 'OTHER') && t.id !== 'dt_mulkiya')))
        .sort((a, b) => {
          const ai = priority.indexOf(a.id), bi = priority.indexOf(b.id);
          return (ai < 0 ? 100 : ai) - (bi < 0 ? 100 : bi) || a.name.localeCompare(b.name);
        })))
      .catch((e) => setError(e.message || 'Document types could not load'))
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; folderScanId.current++; };
  }, [isOpen, mode, preselectedEntityId, preselectedEntityName, preselectedEntityReferenceNumber]);

  useEffect(() => {
    if (!isOpen || mode === 'Company' || employee || query.trim().length < 2) {
      setResults([]);
      return;
    }
    let current = true;
    const timer = window.setTimeout(() => {
      documentService.searchEntities(query.trim(), mode)
        .then((found) => { if (current) setResults(found); })
        .catch((e) => { if (current) setError(e.message || 'Employee search failed'); });
    }, 300);
    return () => { current = false; window.clearTimeout(timer); };
  }, [isOpen, query, employee, mode]);

  useEffect(() => {
    if (!isOpen || !employee) {
      setDocs([]);
      return;
    }
    let current = true;
    setLoadingDocs(true);
    setDocsReady(false);
    setFolderReview([]);
    setDocs([]);
    documentService.getDocuments({ entityType: mode, entityId: employee.id, pageSize: 500 })
      .then(async ({ documents }) => {
        if (!current) return;
        const active = documents.filter((d) => !d.is_archived && d.status !== 'ARCHIVED');
        setDocs(active);
        setDocsReady(true);
        setExpiryDates(Object.fromEntries(active.filter(d=>d.expiry_date).map(d=>[d.document_type_id,d.expiry_date!])));
        setExpiryDirty({});

      })
      .catch((e) => { if (current) setError(e.message || 'Documents could not load'); })
      .finally(() => { if (current) setLoadingDocs(false); });
    return () => { current = false; };
  }, [isOpen, employee?.id, mode]);

  useEffect(() => {
    const urls = Object.fromEntries(Object.entries(files)
      .map(([id, file]) => [id, URL.createObjectURL(file)]));
    setPreviews(urls);
    return () => Object.values(urls).forEach((url) => URL.revokeObjectURL(url));
  }, [files]);

  if (!isOpen) return null;

  const selectFile = (id: string, file?: File) => {
    if (!file) return;
    const slot = id.split(':')[1];
    if (!(slot === 'pdf' ? file.type === 'application/pdf' : slot === 'file' ? ['application/pdf', 'image/png', 'image/jpeg'].includes(file.type) : ['image/png', 'image/jpeg'].includes(file.type))) {
      setError('PDF, JPG ya PNG file select karein');
      return;
    }
    if (file.size > MAX_FILE_SIZE_BYTES) {
      setError('Har file maximum 10 MB ho sakti hai');
      return;
    }
    setError('');
    const [typeId] = id.split(':');
    const named = slot === 'front' || slot === 'back'
      ? new File([file], `${slot}__${file.name}`, { type: file.type }) : file;
    setFiles((previous) => {
      const next = { ...previous };
      if (hasSides(typeId)) {
        if (slot === 'pdf') { delete next[`${typeId}:front`]; delete next[`${typeId}:back`]; }
        else delete next[`${typeId}:pdf`];
      }
      next[id] = named;
      return next;
    });
  };


  const scanFolder = async (selected: File[]) => {
    if (!employee || !docsReady || loading || loadingDocs || saving || scanningFolder || !selected.length) return;
    if (selected.length > 150) { setError('Choose one employee folder with at most 150 files.'); return; }
    const scanId = ++folderScanId.current;
    setScanningFolder(true); setError(''); setProgress('Reading documents…');
    setFolderReview(selected.map(file=>({file,reason:'Waiting to read',assigned:false})));
    let reader: Awaited<ReturnType<typeof createFolderReader>>|undefined;
    let completed=0;
    try {
      // Keep each folder tied to the employee originally selected, and fail closed if the record disappears.
      const profile=await masterEmployeeService.getMasterEmployeeById(employee.id);
      if(!profile || profile.id!==employee.id)throw new Error('Employee record could not be verified. No files uploaded.');
      const expected=String(profile.emirates_id_number||'').replace(/\D/g,'');
      reader=await createFolderReader();
      const inspected:{file:File;match?:FolderMatch;reason?:string;confidence:number;index:number;text?:string;expiry?:string}[]=[];
      const update=(index:number,patch:Partial<FolderReviewItem>)=> {
        if(scanId===folderScanId.current)setFolderReview(rows=>rows.map((row,i)=>i===index?{...row,...patch}:row));
      };
      for (let index=0;index<selected.length;index++) {
        if (scanId !== folderScanId.current) return;
        const raw=selected[index];const mime=folderMime(raw);
        setProgress('Reading '+(index+1)+' / '+selected.length+': '+raw.name);
        update(index,{reason:'Reading actual document…'});
        if (!mime || !raw.size || raw.size > MAX_FILE_SIZE_BYTES) {
          const reason=!mime?'Unsupported format':!raw.size?'Empty file — extract or download it first':'Over 10 MB';
          inspected.push({file:raw,reason,confidence:0,index});update(index,{reason});continue;
        }
        const file=raw.type===mime?raw:new File([raw],raw.name,{type:mime});
        try{
          const result=await reader.read(file,types);
          const ids=readFolderEids(result.text);
          const mismatch=ids.length>1 || (expected.length===15&&ids.length===1&&ids[0]!==expected);
          const reason=mismatch?'Identity number does not match selected employee — not uploaded':!result.match?'Document type could not be identified from its contents — not uploaded':undefined;
          inspected.push({file,match:result.match,reason,confidence:result.confidence,index,text:result.text,expiry:result.expiry});
          update(index,{label:result.match?.label,reason:reason||'Recognized — waiting to upload',expiry:result.expiry});
        }catch(e:any){
          const reason='Could not open/read file: '+(e?.message||'Check that it is extracted and available on this device');
          inspected.push({file,reason,confidence:0,index});update(index,{reason});
        }
      }
      if (scanId !== folderScanId.current) return;
      // Re-read current storage immediately before auto-upload. Never overwrite a saved document.
      const latest=await documentService.getDocuments({entityType:mode,entityId:employee.id,pageSize:500});
      const active=latest.documents.filter(d=>!d.is_archived&&d.status!=='ARCHIVED');
      setDocs(active);
      const occupied=[...Object.keys(files),...active.map(d=>d.document_type_id+':'+(hasSides(d.document_type_id)?slotOf(d):'file'))];
      const candidates=inspected.filter(x=>x.match&&!x.reason).sort((a,b)=>b.confidence-a.confidence||a.index-b.index);
      const datesByType=new Map<string,Set<string>>();
      for(const entry of candidates){const id=entry.match!.key.split(':')[0];if(entry.expiry){const dates=datesByType.get(id)||new Set<string>();dates.add(entry.expiry);datesByType.set(id,dates);}}
      for(const entry of candidates){
        if(scanId!==folderScanId.current)return;
        const match=entry.match!;
        if(occupied.some(key=>folderSlotConflicts(key,match.key))){update(entry.index,{reason:'Already saved or another scan selected for this document — not replaced'});continue;}
        const [typeId,slot]=match.key.split(':');const type=types.find(t=>t.id===typeId);
        if(!type){update(entry.index,{reason:'Document type unavailable'});continue;}
        const file=slot==='front'||slot==='back'?new File([entry.file],slot+'__'+entry.file.name,{type:entry.file.type}):entry.file;
        update(entry.index,{reason:'Uploading '+match.label+'…'});
        setProgress('Uploading '+match.label+' ('+(completed+1)+' completed next)');
        try{
          const result=await clientStorageService.uploadDocumentDirectly(file,{entity_type:mode,entity_id:employee.id,entity_name:employee.name,document_type_id:type.id,document_type_name:type.name,description:type.name+' for '+employee.name});
          if(!result.document?.id)throw new Error('Upload not confirmed');
          occupied.push(match.key);completed++;
          const dates=datesByType.get(type.id);
          const expiry=requiresScannedExpiry(type)&&dates?.size===1?[...dates][0]:'';
          let reason:string|undefined;
          if(expiry){
            try{const updated=await clientStorageService.updateDocumentExpiry(result.document.id,expiry,true);result.document={...result.document,...updated};setExpiryDates(old=>({...old,[type.id]:updated.expiry_date||expiry}));}
            catch{reason='Saved, but expiry could not be recorded. Use Read missing expiry dates.';}
          }else if(requiresScannedExpiry(type))reason='Saved; expiry not readable or conflicting.';
          setDocs(previous=>[result.document,...previous.filter(d=>d.id!==result.document.id)]);
          update(entry.index,{assigned:true,label:match.label,reason,expiry:result.document.expiry_date||undefined});
        }catch(e:any){update(entry.index,{reason:'Upload failed: '+(e?.message||'Choose folder again to retry')});}
      }
      if(scanId!==folderScanId.current)return;
      setProgress(completed+' uploaded automatically · '+(selected.length-completed)+' not uploaded');
      // Portrait processing is deliberately independent of the document upload.
      if(reader){await reader.close().catch(()=>{});reader=undefined;}
      if(mode==='Employee'){
        const localSources=candidates.filter(x=>x.match&&x.text).map(x=>({file:x.file,text:x.text!,typeId:x.match!.key.split(':')[0],side:x.match!.key.split(':')[1]}));
        void autoEmployeePortrait(profile,types,localSources).catch(()=>{});
      }
      if(completed)onSuccess({uploaded:completed});
    } catch (e: any) {
      if (scanId === folderScanId.current) {setError(e?.message || 'Folder could not be read.');setProgress(completed+' uploaded');if(completed)onSuccess({uploaded:completed});}
    } finally {
      if(reader)await reader.close().catch(()=>{});
      if (scanId === folderScanId.current) setScanningFolder(false);
    }
  };

  const saveAll = async () => {
    if (!employee || saving || scanningFolder) return;
    const queued = Object.entries(files);
    const expiryUpdates = docs.filter((d) => expiryDirty[d.document_type_id] && expiryDates[d.document_type_id] !== undefined);
    if (!queued.length && !expiryUpdates.length) { setError('Kam az kam ek document select karein ya expiry date add karein'); return; }
    setSaving(true);
    setFolderReview([]);
    setError('');
    let completed = 0;
    const failures: string[] = [];
    const replacedIds = new Set<string>();
    const archivedIds = new Set<string>();
    let reader: Awaited<ReturnType<typeof createFolderReader>>|undefined;
    const manualSources:{file:File;text:string;typeId:string;side?:string}[]=[];
    for (const [key, file] of queued) {
      const [typeId, slot = 'pdf'] = key.split(':');
      const type = types.find((item) => item.id === typeId);
      if (!type) continue;
      const matching = docs.filter((d) => d.document_type_id === typeId)
        .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
      const existing = matching.find((d) => slotOf(d) === slot) ||
        (!hasSides(typeId) ? matching[0] : undefined) ||
        (hasSides(typeId) && slot === 'pdf' ? matching[0] :
          hasSides(typeId) && slot === 'front' ? matching.find((d) => slotOf(d) === 'pdf') : undefined);
      setProgress(`Uploading ${completed + failures.length + 1} / ${queued.length}: ${labelFor(type)}`);
      let scannedExpiry='';
      if(mode==='Employee'){
        try{
          setProgress('Reading '+labelFor(type)+'…');
          reader ||= await createFolderReader();
          const scan=await reader.read(file,types);
          if(scan.match?.key.split(':')[0]===typeId){
            scannedExpiry=scan.expiry;
            manualSources.push({file,text:scan.text,typeId,side:scan.match.key.split(':')[1]});
          }
        }catch{/* Manual upload still works if OCR cannot read the document. */}
      }
      try {
        const result = await clientStorageService.uploadDocumentDirectly(file, {
          entity_type: mode,
          entity_id: employee.id,
          entity_name: employee.name,
          document_type_id: typeId,
          document_type_name: type.name,
          document_number: existing?.document_number || `DOC-${crypto.randomUUID()}`,
          documentId: existing?.id,
          versionNumber: existing ? (existing.current_version_number || 1) + 1 : undefined,
          replacementReason: existing ? `New scan uploaded from ${mode.toLowerCase()} document boxes` : undefined,
          description: `${type.name} for ${employee.name}`,
        });
        const expiryDate = expiryDirty[typeId] ? expiryDates[typeId]||'' : scannedExpiry || (mode!=='Employee'?expiryDates[typeId]||'':'');
        if (result.document && expiryDate) {
          try { const updated=await clientStorageService.updateDocumentExpiry(result.document.id,expiryDate);result.document={...result.document,...updated};setExpiryDates(previous=>({...previous,[typeId]:expiryDate})); }
          catch { failures.push(labelFor(type)+': uploaded, but expiry could not be saved'); }
        }
        completed++;
        if (existing) replacedIds.add(existing.id);
        setFiles((previous) => {
          const next = { ...previous };
          delete next[key];
          return next;
        });
        if (result.document) setDocs((previous) => [
          result.document, ...previous.filter((d) => d.id !== result.document.id),
        ]);
        if (result.document && hasSides(typeId) && slot === 'pdf') {
          // A single PDF replaces the old pair; keep only the PDF as the active record.
          for (const stale of matching.filter((d) => d.id !== result.document.id)) {
            try {
              await documentService.archiveDocument(stale.id);
              archivedIds.add(stale.id);
              setDocs((previous) => previous.filter((d) => d.id !== stale.id));
            } catch (e: any) {
              failures.push(`${labelFor(type)} old scan: ${e?.message || 'Could not archive'}`);
            }
          }
        }
      } catch (e: any) {
        failures.push(`${labelFor(type)}: ${e?.message || 'Upload failed'}`);
      }
    }
    for (const existing of expiryUpdates) {
      if (replacedIds.has(existing.id) || archivedIds.has(existing.id)) continue;
      const expiryDate = expiryDates[existing.document_type_id] || '';
      setProgress(`Saving expiry: ${existing.document_type_name || existing.document_type_id}`);
      try {
        const updated = await clientStorageService.updateDocumentExpiry(existing.id, expiryDate);
        setDocs((previous) => previous.map((d) => d.id === updated.id ? updated : d));
        setExpiryDirty((previous) => ({ ...previous, [existing.document_type_id]: false }));
        completed++;
      } catch (e: any) {
        failures.push(`${existing.document_type_name || existing.document_type_id}: ${e?.message || 'Expiry save failed'}`);
      }
    }
    if(reader)await reader.close().catch(()=>{});
    if(mode==='Employee'&&completed>0){
      void masterEmployeeService.getMasterEmployeeById(employee.id).then(profile=>profile?.id===employee.id?autoEmployeePortrait(profile,types,manualSources):undefined).catch(()=>{});
    }
    setSaving(false);
    setProgress('');
    if (completed) onSuccess({ uploaded: completed });
    if (failures.length) {
      setError(`${completed} saved. ${failures.join(' | ')}. Failed files are still selected; retry Save.`);
    } else {
      onClose();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-950/60">
      <div className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white rounded-2xl shadow-2xl w-full max-w-5xl flex flex-col overflow-hidden" style={{ height: "calc(100dvh - 24px)", maxHeight: 840 }}>
        <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-700 flex justify-between gap-3">
          <div>
            <h3 className="font-bold text-base">{mode === 'Company' ? 'Company Documents' : mode === 'Vehicle' ? 'Vehicle Documents' : 'Employee Documents'}</h3>
            <p className="text-xs text-slate-500">{mode === 'Company' ? 'Company ke documents select karein' : mode === 'Vehicle' ? 'Bike plate search karein' : 'Employee select karein'}, boxes mein files lagayein, phir Save All karein.</p>
          </div>
          <button type="button" aria-label="Close" disabled={saving || scanningFolder} onClick={onClose} className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"><X size={18}/></button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-4">
          {error && <div role="alert" className="flex gap-2 p-3 rounded-xl bg-rose-50 text-rose-700 text-xs break-words"><AlertTriangle size={16} className="shrink-0"/>{error}</div>}
          <div className="relative">
            <label className="block text-xs font-bold mb-1.5">{mode === 'Company' ? 'Company' : mode === 'Vehicle' ? 'Vehicle / Bike *' : 'Employee *'}</label>
            {employee ? (
              <div className="flex items-center justify-between rounded-xl border border-blue-200 bg-blue-50 dark:bg-slate-800 dark:border-slate-700 p-3 gap-2 text-sm">
                <span className="font-semibold">{employee.name} <span className="text-xs text-slate-500">{employee.code}</span></span>
                {!preselectedEntityId && mode !== 'Company' && <button type="button" disabled={saving || scanningFolder} onClick={() => { setEmployee(null); setFiles({}); setFolderReview([]); setDocsReady(false); setQuery(''); }} className="text-blue-700 text-xs font-bold">Change</button>}
              </div>
            ) : mode === 'Company' ? <p className="text-sm text-slate-500">Resolving company record...</p> : (
              <>
                <div className="relative"><Search size={16} className="absolute top-3 left-3 text-slate-400"/><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={mode === 'Vehicle' ? 'Search bike plate number or code' : 'Search employee name or code'} className="w-full border dark:border-slate-700 dark:bg-slate-800 rounded-xl pl-9 pr-3 py-2.5 text-sm"/></div>
                {query.trim().length >= 2 && <div className="relative z-20 mt-2 w-full max-h-[340px] overflow-y-auto overscroll-contain border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-800 shadow-lg divide-y divide-slate-100 dark:divide-slate-700">
                  {results.map((person) => <button key={person.id} type="button" onClick={() => { setEmployee(person); setQuery(''); setResults([]); setFiles({}); setError(''); }} className="block w-full text-left px-4 py-3 hover:bg-blue-50 dark:hover:bg-slate-700 text-sm min-h-12">{person.name} <span className="text-xs text-slate-500">{person.code}</span></button>)}
                  {!results.length && <p className="p-3 text-xs text-slate-500">No matching {mode === 'Vehicle' ? 'vehicle' : 'employee'} yet</p>}
                </div>}
              </>
            )}
          </div>

          {mode === 'Employee' && employee && docsReady && !loading && !loadingDocs && !!types.length && <section className="rounded-xl border border-blue-200 bg-blue-50/50 dark:bg-slate-800 dark:border-slate-700 p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="font-bold text-sm">Smart Folder Upload</h4>
                <p className="text-xs text-slate-500">Select only {employee.name}'s folder. The system reads each document and uploads it to the right box automatically.</p>
                <p className="text-[11px] text-slate-500">PDF, JPG, PNG · Reads actual image and PDF contents, even WhatsApp filenames. Existing documents are not replaced.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <label className={'inline-flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold bg-blue-600 text-white ' + (saving || scanningFolder ? 'opacity-50' : 'cursor-pointer')}>
                  <Upload size={15}/> {scanningFolder ? 'Reading / uploading…' : 'Choose Folder'}
                  <input type="file" multiple {...{ webkitdirectory: '' }} className="sr-only" disabled={saving || scanningFolder} onChange={e => { const files = Array.from(e.currentTarget.files || []); e.currentTarget.value = ''; void scanFolder(files); }}/>
                </label>
                <label className={'inline-flex px-3 py-2 rounded-lg text-xs font-bold border border-blue-300 text-blue-700 dark:text-blue-300 ' + (saving || scanningFolder ? 'opacity-50' : 'cursor-pointer')}>
                  Select Multiple Files
                  <input type="file" multiple accept=".pdf,.jpg,.jpeg,.png" className="sr-only" disabled={saving || scanningFolder} onChange={e => { const files = Array.from(e.currentTarget.files || []); e.currentTarget.value = ''; void scanFolder(files); }}/>
                </label>
              </div>
            </div>
            {!!folderReview.length && <div className="space-y-2">
              <p className="text-xs font-bold" role="status">{folderReview.filter(row => row.assigned).length} uploaded · {scanningFolder ? 'Processing documents…' : folderReview.filter(row => !row.assigned).length + ' not uploaded'}</p>
              <div className="max-h-56 overflow-auto divide-y divide-slate-200 dark:divide-slate-700 rounded-lg border border-slate-200 dark:border-slate-700">
                {folderReview.map((row, index) => <div key={index} className="p-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold break-all">{row.file.name}</p>
                    <p className={row.assigned ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-300'}>{row.assigned ? 'Uploaded: ' + row.label + (row.expiry?' · '+row.expiry+' · '+expiryStatusText(row.expiry):'') + (row.reason?' · '+row.reason:'') : row.reason}</p>
                  </div>

                </div>)}
              </div>
              <p className="text-[11px] text-slate-500">No manual assignment or Save All required for folder uploads. Expiry dates are saved when readable. Existing files are never replaced automatically.</p>
            </div>}
          </section>}

          {employee && (loading || loadingDocs) && <p className="text-sm text-slate-500">Loading document boxes...</p>}
          {employee && !loading && !loadingDocs && <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {types.filter(type=>type.id!=='dt_photo').map((type) => {
              const matches = docs.filter((d) => d.document_type_id === type.id)
                .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
              const renderSlot = (slot: 'pdf' | 'front' | 'back' | 'file') => {
                const key = type.id + ':' + slot;
                const file = files[key];
                const existing = slot === 'file' ? matches[0] : matches.find((d) => slotOf(d) === slot);
                const preview = previews[key];
                return <div key={slot} className="min-w-0 rounded-lg border border-slate-200 dark:border-slate-700 p-2 space-y-2">
                  <div className="flex justify-between items-center">
                    <span className="text-xs font-bold">{slot === 'file' ? 'Document file' : slot === 'pdf' ? 'Single PDF' : slot === 'front' ? 'Front image' : 'Back image'}</span>
                    {existing && <span className="text-[10px] text-emerald-700">Saved</span>}
                  </div>
                  <div className="h-24 rounded-lg bg-slate-100 dark:bg-slate-800 overflow-hidden flex items-center justify-center">
                    {file && preview ? <DocumentFilePreview source={preview} fileName={file.name} mimeType={file.type} label={labelFor(type)+' '+slot}/> : existing ? <DocumentFilePreview documentId={existing.id} version={existing.current_version_number} fileName={existing.current_file_name} label={labelFor(type)+' '+slot}/> :
                      <div className="text-center text-slate-400"><FileText size={20} className="mx-auto mb-1"/><span className="text-[11px]">Empty</span></div>}
                  </div>
                  {existing && <button type="button" onClick={async () => {
                    try {
                      const url = (await clientStorageService.getAuthorizedReadUrl(existing.id)).readUrl;
                      const blob = await (await fetch(url)).blob();
                      const objectUrl = URL.createObjectURL(blob);
                      window.open(objectUrl, '_blank', 'noopener,noreferrer');
                      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
                    } catch (e: any) { setError(e.message || 'Document could not open'); }
                  }} className="text-xs text-blue-700 font-semibold">View saved</button>}
                  <label className="block cursor-pointer text-center rounded-lg bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 py-2 text-xs font-bold">
                    {file ? 'Change selected' : existing ? 'Upload new version' : 'Choose file'}
                    <input type="file" accept={slot === 'pdf' ? '.pdf' : slot === 'file' ? '.pdf,.jpg,.jpeg,.png' : '.jpg,.jpeg,.png'} disabled={saving || scanningFolder} className="sr-only" onChange={(e) => { selectFile(key, e.target.files?.[0]); e.target.value = ''; }}/>
                  </label>
                  {file && <div className="flex items-center justify-between gap-1 text-[11px] text-emerald-700">
                    <span className="truncate" title={file.name}>Ready: {file.name}</span>
                    <button type="button" disabled={saving || scanningFolder} onClick={() => setFiles((previous) => {
                      const next = { ...previous }; delete next[key]; return next;
                    })} className="text-rose-600 shrink-0">Remove</button>
                  </div>}
                </div>;
              };
              return <div key={type.id} className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 min-w-0 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <h4 className="font-bold text-sm">{labelFor(type)}</h4>
                  {!!matches.length && <span className="text-[10px] text-emerald-700 bg-emerald-50 rounded px-2 py-1">Saved</span>}
                </div>
                {hasSides(type.id) ? <>
                  <p className="text-[11px] text-slate-500">Front aur back images, ya ek PDF select karein.</p>
                  <div className="grid grid-cols-2 gap-2">{renderSlot('front')}{renderSlot('back')}</div>
                  {renderSlot('pdf')}
                </> : renderSlot('file')}
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">Expiry date
                  <input type="date" value={expiryDates[type.id] || ''} disabled={saving || scanningFolder} onChange={(event) => {
                    setExpiryDates((previous) => ({ ...previous, [type.id]: event.target.value }));
                    setExpiryDirty((previous) => ({ ...previous, [type.id]: true }));
                  }} className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 dark:bg-slate-800 px-2 py-1.5 text-xs" />
                </label>
                {!!expiryDates[type.id]&&<p className="text-xs font-semibold text-slate-600 dark:text-slate-300">{expiryStatusText(expiryDates[type.id])}</p>}
              </div>;
            })}
            {!types.length && <p className="text-sm text-rose-600">No document types available. Please check Document Settings.</p>}
          </div>}
        </div>
        <div className="p-4 border-t border-slate-200 dark:border-slate-700 flex flex-wrap justify-between items-center gap-3">
          <span className="text-xs text-slate-500">{progress || `${Object.keys(files).length} files selected`}</span>
          <button type="button" disabled={!employee || (!Object.keys(files).length && !Object.values(expiryDirty).some(Boolean)) || saving || scanningFolder || loadingDocs} onClick={()=>void saveAll()} className="inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold bg-blue-600 text-white disabled:opacity-50">
            {saving ? 'Uploading...' : <><Upload size={16}/> Save All Documents</>}
          </button>
        </div>
      </div>
    </div>
  );
};
