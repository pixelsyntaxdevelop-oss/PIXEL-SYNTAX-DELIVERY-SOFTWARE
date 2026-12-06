import React, { useEffect, useRef, useState } from 'react';
import { Upload, X, Camera } from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import { masterEmployeeService } from '../../services/masterEmployeeService';
import { documentService } from '../../services/documentService';
import { clientStorageService, MAX_FILE_SIZE_BYTES } from '../../services/fileStorageService';
import type { DbEmployeeMaster, DbEntityDocument, DbBranch, DbDepartment } from '../../types/database';
import { formatEid, isValidEid, normalizeEid, validDate } from './eidIdentity';
import { defaultPortrait, loadIdentityCanvas, makePortrait, readIdentity, type PortraitRect } from './eidMedia';

type Props = { mode: 'import'|'photos'; onClose:()=>void; onSaved:()=>void; initialEmployee?: DbEmployeeMaster };
type Match = { id:string; full_name:string; employee_code:string; is_archived?:boolean };
const field='w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm';
const button='px-3 py-2 rounded-lg text-xs font-bold border border-slate-300 dark:border-slate-700 disabled:opacity-50';
const photoType=(types:any[])=>types.find(t=>t.is_active!==false&&(t.id==='dt_photo'||/^profile photo$/i.test(t.name)));
async function exactMatch(eid:string) {
  const response=await apiClient.get<Match[]>( '/api/erp/storage/identity-import-check?eid='+encodeURIComponent(normalizeEid(eid)));
  if(response.error||!Array.isArray(response.data))throw new Error(response.error||'Duplicate check unavailable');
  return response.data;
}
async function activeDocs(employeeId:string) {
  const result=await documentService.getDocuments({entityType:'Employee',entityId:employeeId,pageSize:500});
  return result.documents.filter(d=>!d.is_archived&&d.status!=='ARCHIVED'&&d.entity_id===employeeId);
}
const isPhoto=(d:DbEntityDocument)=>d.document_type_id==='dt_photo'||/^profile photo$/i.test(d.document_type_name||'');
const isEid=(d:DbEntityDocument)=>['dt_eid','dt_emirates_id'].includes(d.document_type_id)||/^emirates id$/i.test(d.document_type_name||'');
export function EmployeeIdImportModal({mode,onClose,onSaved,initialEmployee}:Props) {
  const [busy,setBusy]=useState(false), [error,setError]=useState(''), [notice,setNotice]=useState('');
  const [queue,setQueue]=useState<File[]>([]),[index,setIndex]=useState(0),[original,setOriginal]=useState<File|null>(null);
  const [canvas,setCanvas]=useState<HTMLCanvasElement|null>(null),[source,setSource]=useState('');
  const [name,setName]=useState(''),[eid,setEid]=useState(''),[expiry,setExpiry]=useState('');
  const [branch,setBranch]=useState(''),[department,setDepartment]=useState(''),[mobile,setMobile]=useState('');
  const [branches,setBranches]=useState<DbBranch[]>([]),[departments,setDepartments]=useState<DbDepartment[]>([]);
  const [employees,setEmployees]=useState<DbEmployeeMaster[]>([]),[employeeId,setEmployeeId]=useState(initialEmployee?.id||'');
  const [savedEids,setSavedEids]=useState<DbEntityDocument[]>([]),[selectedDoc,setSelectedDoc]=useState('');
  const [rect,setRect]=useState<PortraitRect>(defaultPortrait),[portrait,setPortrait]=useState<File|null>(null),[photoUrl,setPhotoUrl]=useState('');
  const [verified,setVerified]=useState(false),[includePhoto,setIncludePhoto]=useState(true);
  const [match,setMatch]=useState<Match[]|null>(null),[created,setCreated]=useState<DbEmployeeMaster|null>(null);
  const [savedCard,setSavedCard]=useState(false),[savedPhoto,setSavedPhoto]=useState(false);
  const [search,setSearch]=useState('');
  const drag=useRef<{x:number;y:number}|null>(null);
  const selected=employees.find(e=>e.id===employeeId)|| (initialEmployee?.id===employeeId?initialEmployee:undefined);
  useEffect(()=>{let live=true;Promise.all([masterEmployeeService.getBranches(),masterEmployeeService.getDepartments(),mode==='photos'?masterEmployeeService.getMasterEmployees():Promise.resolve([])]).then(([b,d,e])=>{if(live){setBranches(b);setDepartments(d);setEmployees(e);}}).catch(e=>{if(live)setError(e.message||'Employee masters unavailable');});return()=>{live=false;};},[mode]);
  useEffect(()=>{if(!portrait){setPhotoUrl('');return;}const url=URL.createObjectURL(portrait);setPhotoUrl(url);return()=>URL.revokeObjectURL(url);},[portrait]);
  useEffect(()=>{let live=true;if(canvas)makePortrait(canvas,rect).then(p=>{if(live)setPortrait(p);}).catch(()=>{});return()=>{live=false;};},[canvas,rect]);
  const clearCard=()=>{setOriginal(null);setCanvas(null);setSource('');setPortrait(null);setName('');setEid('');setExpiry('');setMobile('');setVerified(false);setMatch(null);setCreated(null);setSavedCard(false);setSavedPhoto(false);setRect(defaultPortrait);};
  const scan=async(file:File, read:boolean)=>{
    if(!file.size||file.size>MAX_FILE_SIZE_BYTES||!/\.(pdf|png|jpe?g)$/i.test(file.name))throw new Error('Choose a PDF, JPG or PNG under 10 MB');
    const type = /\.pdf$/i.test(file.name)?'application/pdf':/\.png$/i.test(file.name)?'image/png':'image/jpeg';
    if(file.type && file.type!==type)throw new Error('File extension and type do not match');
    file=new File([file],file.name,{type});setOriginal(file); const loaded=await loadIdentityCanvas(file);setCanvas(loaded.canvas);setSource(loaded.canvas.toDataURL('image/jpeg',.85));setRect(defaultPortrait);setVerified(false);
    if(read){let extracted;try{extracted=await readIdentity(loaded.canvas,loaded.text);}catch{setNotice('OCR could not read this scan. Enter the details from the preview manually.');return;}
      setName(extracted.name);setEid(extracted.eid);setExpiry(extracted.expiry);
      if(extracted.ambiguous)setNotice('More than one ID number was detected. Verify the correct card manually.');
      if(isValidEid(extracted.eid))setMatch(await exactMatch(extracted.eid));
    }
  };
  const prepare=async(files:File[])=>{if(!files.length)return;setBusy(true);setError('');setNotice('');clearCard();setQueue(files);setIndex(0);try{await scan(files[0],true);}catch(e:any){setError(e.message);}finally{setBusy(false);}};
  const next=async()=>{if(created&&(!savedCard||(includePhoto&&!savedPhoto))&&!window.confirm('Employee is created but some documents were not saved. Continue to the next ID?'))return;if(index+1>=queue.length){onClose();return;}setBusy(true);setError('');setNotice('');clearCard();setIndex(index+1);try{await scan(queue[index+1],true);}catch(e:any){setError(e.message);}finally{setBusy(false);}};
  const loadStored=async(id:string)=>{
    setBusy(true);setError('');setNotice('');clearCard();setEmployeeId(id);setSavedEids([]);setSelectedDoc('');
    try{const docs=await activeDocs(id);
      if(docs.some(isPhoto)){setNotice('A profile photo is already saved. No replacement was made.');return;}
      const ids=docs.filter(isEid).filter(d=>!/^back__/i.test(d.current_file_name||''));
      setSavedEids(ids);if(!ids.length){setNotice('No front Emirates ID document found for this employee.');return;}
      const doc=ids[0];setSelectedDoc(doc.id);const auth=await clientStorageService.getAuthorizedReadUrl(doc.id);const r=await fetch(auth.readUrl);if(!r.ok)throw new Error('Saved ID could not be read');const b=await r.blob();await scan(new File([b],auth.fileName,{type:auth.mimeType}),false);
    }catch(e:any){setError(e.message);}finally{setBusy(false);}
  };
  useEffect(()=>{if(mode==='photos'&&initialEmployee)void loadStored(initialEmployee.id);},[initialEmployee?.id,mode]);
  const changeStored=async(id:string)=>{setBusy(true);setError('');setVerified(false);setPortrait(null);setCanvas(null);setSource('');setOriginal(null);setSelectedDoc(id);try{const auth=await clientStorageService.getAuthorizedReadUrl(id);const r=await fetch(auth.readUrl);if(!r.ok)throw new Error('Saved ID unavailable');await scan(new File([await r.blob()],auth.fileName,{type:auth.mimeType}),false);}catch(e:any){setError(e.message);}finally{setBusy(false);}};
  const savePhoto=async(emp:DbEmployeeMaster)=>{
    const docs=await activeDocs(emp.id);if(docs.some(isPhoto))return;
    const type=photoType(await documentService.getDocumentTypes());
    if(!type||!portrait)throw new Error('Profile Photo document type or crop is unavailable');
    await clientStorageService.uploadDocumentDirectly(portrait,{entityType:'Employee',entityId:emp.id,entityName:emp.full_name,documentTypeId:type.id,documentTypeName:type.name});
    window.dispatchEvent(new Event('employee-profile-photo-saved'));
  };
  const save=async()=>{
    setBusy(true);setError('');setNotice('');
    try{
      if(!verified)throw new Error('Confirm the identity and portrait preview first.');
      if(mode==='photos'){
        if(!selected||!portrait||!selectedDoc)throw new Error('Select a saved Emirates ID first.');
        await savePhoto(selected);setSavedPhoto(true);setNotice('Profile photo saved.');onSaved();return;
      }
      if(!original||!name.trim()||!isValidEid(eid)||!validDate(expiry))throw new Error('Verify name, 15-digit Emirates ID and expiry date.');
      let emp=created;
      if(!emp){
        const existing=await exactMatch(eid);setMatch(existing);
        if(existing.length){setNotice('Employee already exists. No duplicate created.');return;}
        if(!branch||!department)throw new Error('Select branch and department for the new employee.');
        const response=await apiClient.post<DbEmployeeMaster>('/api/erp/master-employees',{
          identity_import:true,full_name:name.trim(),emirates_id_number:formatEid(eid),emirates_id_expiry:expiry,
          branch_id:branch,department_id:department,current_status:'Available / Unassigned',
          personal_mobile:mobile.trim()||undefined,company_mobile:mobile.trim()||undefined
        });
        if(response.error||!response.data?.id)throw new Error(response.error||'Employee creation failed');
        emp=response.data;setCreated(emp);onSaved();
      }
      if(!savedCard){
        const docs=await activeDocs(emp.id);
        const already=docs.find(isEid);
        const eidType=(await documentService.getDocumentTypes()).find(t=>t.is_active!==false&&(t.id==='dt_eid'||t.id==='dt_emirates_id'||/^emirates id$/i.test(t.name)));
        if(!eidType)throw new Error('Emirates ID document type unavailable');
        const card=already|| (await clientStorageService.uploadDocumentDirectly(
          original.type==='application/pdf'||/\.pdf$/i.test(original.name)?original:new File([original],'front__'+original.name,{type:original.type}),
          {entityType:'Employee',entityId:emp.id,entityName:emp.full_name,documentTypeId:eidType.id,documentTypeName:eidType.name}
        )).document;
        await clientStorageService.updateDocumentExpiry(card.id,expiry);setSavedCard(true);
      }
      if(includePhoto&&!savedPhoto){await savePhoto(emp);setSavedPhoto(true);}
      setNotice('Employee and selected documents saved.');onSaved();
    }catch(e:any){setError(e.message||'Could not save. Retry without creating another employee.');}finally{setBusy(false);}
  };
  const completed=mode==='photos'?savedPhoto:!!created&&savedCard&&(!includePhoto||savedPhoto);
  return <div className="fixed inset-0 z-[70] bg-slate-950/60 flex justify-center items-center p-3"><section role="dialog" aria-modal="true" aria-label={mode==='import'?'Import Emirates ID':'Profile photos from Emirates ID'} className="w-full max-w-4xl max-h-[94dvh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 text-slate-900 dark:text-white p-4 space-y-4 shadow-xl">
    <div className="flex justify-between gap-3"><div><h2 className="font-bold text-lg">{mode==='import'?'Add employees from Emirates ID':'Profile photos from saved Emirates IDs'}</h2><p className="text-xs text-slate-500">Files are read on this device. Review the original and crop before saving.</p></div><button type="button" disabled={busy} onClick={onClose} aria-label="Close"><X/></button></div>
    {mode==='import'?<div className="flex flex-wrap gap-2 items-center"><label className={button+' cursor-pointer'}><Upload size={14} className="inline"/> Choose Emirates ID files<input type="file" multiple accept=".pdf,.jpg,.jpeg,.png" disabled={busy||!!created} className="sr-only" onChange={e=>{const files=Array.from(e.currentTarget.files||[]);e.currentTarget.value='';void prepare(files);}}/></label>{queue.length>0&&<span className="text-xs">{index+1} / {queue.length} · {queue[index]?.name}</span>}</div>:<div className="space-y-2"><input className={field} placeholder="Search employee name or code" value={search} onChange={e=>setSearch(e.target.value)} disabled={busy}/><select value={employeeId} disabled={busy} className={field} onChange={e=>{if(e.target.value)void loadStored(e.target.value);}}><option value="">Select employee</option>{employees.filter(e=>e.id===employeeId||!search||((e.full_name||'')+' '+(e.employee_code||'')).toLowerCase().includes(search.toLowerCase())).map(e=><option key={e.id} value={e.id}>{e.full_name} · {e.employee_code}</option>)}</select>{selected&&<p className="text-xs font-semibold">{selected.full_name} · {selected.employee_code}</p>}{savedEids.length>1&&<select className={field} disabled={busy} value={selectedDoc} onChange={e=>void changeStored(e.target.value)}>{savedEids.map(d=><option key={d.id} value={d.id}>{d.current_file_name||d.id}</option>)}</select>}</div>}
    {busy&&<p role="status" className="text-blue-600 text-sm">Processing…</p>}
    {error&&<p role="alert" className="text-rose-600 text-sm">{error}</p>}{notice&&<p role="status" className="text-emerald-700 text-sm">{notice}</p>}
    {source&&<div className="grid md:grid-cols-2 gap-4">
      <div className="space-y-2"><p className="text-xs font-bold">Drag a rectangle around the card portrait; adjust if needed.</p><div className="relative touch-none select-none" onPointerDown={e=>{if(busy||completed)return;const b=e.currentTarget.getBoundingClientRect();drag.current={x:(e.clientX-b.left)/b.width,y:(e.clientY-b.top)/b.height};e.currentTarget.setPointerCapture(e.pointerId);}} onPointerUp={e=>{if(!drag.current)return;const b=e.currentTarget.getBoundingClientRect(),x=Math.max(0,Math.min(1,(e.clientX-b.left)/b.width)),y=Math.max(0,Math.min(1,(e.clientY-b.top)/b.height)),start=drag.current;drag.current=null;if(Math.abs(x-start.x)>.02&&Math.abs(y-start.y)>.02){setRect({x:Math.min(x,start.x),y:Math.min(y,start.y),width:Math.abs(x-start.x),height:Math.abs(y-start.y)});setVerified(false);}}}><img src={source} alt="Original Emirates ID preview" className="w-full block rounded-lg" draggable={false}/><div className="absolute border-2 border-blue-500 bg-blue-400/10 pointer-events-none" style={{left:rect.x*100+'%',top:rect.y*100+'%',width:rect.width*100+'%',height:rect.height*100+'%'}}/></div>
      <div className="grid grid-cols-2 gap-1">{(['x','y','width','height'] as const).map(k=><label key={k} className="text-[11px]">{k}<input className="w-full" type="range" min={k==='width'||k==='height' ? .02 : 0} max={k==='width'||k==='height'?1:.98} step=".01" value={rect[k]} disabled={busy||completed} onChange={e=>{setRect(p=>({...p,[k]:Number(e.target.value)}));setVerified(false);}}/></label>)}</div>
      <div className="flex gap-3 items-center"><img src={photoUrl||undefined} alt="Cropped photo preview" className="w-24 h-28 object-contain bg-white border rounded"/><p className="text-xs text-slate-500">White canvas around the original crop. No facial editing or matching.</p></div></div>
      <div className="space-y-2">{mode==='import'&&<><label className="block text-xs font-semibold">Full name<input className={field} value={name} disabled={busy||!!created} onChange={e=>{setName(e.target.value);setVerified(false);}}/></label><label className="block text-xs font-semibold">Emirates ID<input className={field} value={eid} disabled={busy||!!created} onChange={e=>{setEid(e.target.value);setMatch(null);setVerified(false);}}/></label><label className="block text-xs font-semibold">Expiry date<input className={field} type="date" value={expiry} disabled={busy||!!created} onChange={e=>{setExpiry(e.target.value);setVerified(false);}}/></label><button type="button" className={button} disabled={busy||!isValidEid(eid)||!!created} onClick={async()=>{setBusy(true);setError('');try{setMatch(await exactMatch(eid));}catch(e:any){setError(e.message);}finally{setBusy(false);}}}>Check duplicate</button>{match&&<p className="text-xs font-bold">{match.length?match.map(m=>m.full_name+' ('+m.employee_code+')'+(m.is_archived?' — archived':'')).join(', ')+' — already exists':'No existing employee found'}</p>}
      <label className="block text-xs">Branch<select className={field} disabled={busy||!!created} value={branch} onChange={e=>setBranch(e.target.value)}><option value="">Select branch</option>{branches.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label><label className="block text-xs">Department<select className={field} disabled={busy||!!created} value={department} onChange={e=>setDepartment(e.target.value)}><option value="">Select department</option>{departments.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label><label className="block text-xs">Mobile (if known)<input className={field} value={mobile} disabled={busy||!!created} onChange={e=>setMobile(e.target.value)}/></label><label className="flex gap-2 text-sm"><input type="checkbox" checked={includePhoto} disabled={busy||savedPhoto} onChange={e=>{setIncludePhoto(e.target.checked);setVerified(false);}}/> Save reviewed portrait as profile photo</label></>}
      <label className="flex gap-2 text-sm font-semibold"><input type="checkbox" checked={verified} disabled={busy||completed} onChange={e=>setVerified(e.target.checked)}/> I verified the identity and selected portrait against the source document.</label>
      <button type="button" className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-bold disabled:opacity-50" disabled={busy||!verified||completed||(mode==='import'&&!!match?.length)} onClick={()=>void save()}>{mode==='photos'?'Save profile photo':created?'Retry remaining documents':'Create employee & save documents'}</button>{completed&&<p className="text-emerald-600 text-sm">Saved successfully</p>}</div>
    </div>}
    {mode==='import'&&queue.length>0&&<div className="flex justify-end gap-2"><button type="button" className={button} disabled={busy} onClick={()=>void next()}>{index+1>=queue.length?'Finish':completed?'Next ID':'Skip / next ID'}</button></div>}
  </section></div>;
}
