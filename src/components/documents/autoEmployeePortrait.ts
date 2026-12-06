import type { DbEmployeeMaster, DbEntityDocument, DbDocumentType } from '../../types/database';
import { documentService } from '../../services/documentService';
import { clientStorageService } from '../../services/fileStorageService';
import { createFolderReader } from './folderDocumentOCR';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

const photoId='dt_photo';
type LocalSource={file:File;text:string;typeId:string;side?:string};
const eidTypes=new Set(['dt_eid','dt_emirates_id']);
const sources=new Set(['dt_eid','dt_emirates_id','dt_labor','dt_work_permit','dt_passport','dt_visa','dt_dl','dt_license']);
import { verifiesPortraitSource, dominantPortrait } from './portraitIdentity';
let detector:Promise<typeof import('@vladmandic/face-api')>|undefined;
function loadDetector(){
  if(!detector)detector=(async()=>{
    const api=await import('@vladmandic/face-api');
    // CPU works without WebGL and does not transmit identity images.
    const tensor=api.tf as unknown as {setBackend(name:string):Promise<boolean>;ready():Promise<void>};
    await tensor.setBackend('cpu');await tensor.ready();
    await api.nets.tinyFaceDetector.loadFromUri('/ocr/portrait');
    return api;
  })().catch(e=>{detector=undefined;throw e;});
  return detector;
}
function imageCanvas(source:CanvasImageSource,width:number,height:number){
  const c=document.createElement('canvas'),scale=Math.min(2,1800/Math.max(width,height));
  c.width=Math.max(1,Math.round(width*scale));c.height=Math.max(1,Math.round(height*scale));
  const ctx=c.getContext('2d');if(!ctx)throw new Error('Image renderer unavailable');
  ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(source,0,0,c.width,c.height);return c;
}
function rotate(source:HTMLCanvasElement,angle:number){
  const c=document.createElement('canvas'),swap=angle===90||angle===270;c.width=swap?source.height:source.width;c.height=swap?source.width:source.height;
  const ctx=c.getContext('2d');if(!ctx)throw new Error('Image renderer unavailable');
  ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);ctx.translate(c.width/2,c.height/2);ctx.rotate(angle*Math.PI/180);ctx.drawImage(source,-source.width/2,-source.height/2);return c;
}
async function cropCanvas(base:HTMLCanvasElement):Promise<{file:File;quality:number}|undefined>{
  const api=await loadDetector();
  for(const angle of [0,90,270,180]){
    const c=angle?rotate(base,angle):base;
    try{
      const faces=await api.detectAllFaces(c,new api.TinyFaceDetectorOptions({inputSize:608,scoreThreshold:.55}));
      const box=dominantPortrait(faces,c.width,c.height);
      if(!box)continue;
      const out=document.createElement('canvas');out.width=360;out.height=450;
      const ctx=out.getContext('2d');if(!ctx)continue;
      ctx.fillStyle='white';ctx.fillRect(0,0,360,450);
      const scale=Math.min(340/box.width,430/box.height);
      ctx.drawImage(c,box.x,box.y,box.width,box.height,(360-box.width*scale)/2,(450-box.height*scale)/2,box.width*scale,box.height*scale);
      const blob=await new Promise<Blob|null>(resolve=>out.toBlob(resolve,'image/jpeg',.9));
      if(blob)return {file:new File([blob],'profile-photo.jpg',{type:'image/jpeg'}),quality:Math.min(box.width,box.height)};
    }finally{if(angle){c.width=0;c.height=0;}}
  }
}
async function extractPortrait(file:File){
  if(file.type==='application/pdf'){
    const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');pdfjs.GlobalWorkerOptions.workerSrc=pdfWorkerUrl;
    const task=pdfjs.getDocument({data:new Uint8Array(await file.arrayBuffer())});
    try{
      const pdf=await task.promise;
      for(let i=1;i<=Math.min(3,pdf.numPages);i++){
        const page=await pdf.getPage(i),base=page.getViewport({scale:1}),viewport=page.getViewport({scale:Math.min(3,1800/Math.max(base.width,base.height))});
        const c=document.createElement('canvas');c.width=Math.ceil(viewport.width);c.height=Math.ceil(viewport.height);const ctx=c.getContext('2d');if(!ctx)continue;
        try{await page.render({canvas:c,canvasContext:ctx,viewport,background:'white'}).promise;const portrait=await cropCanvas(c);if(portrait)return portrait;}finally{c.width=0;c.height=0;}
      }
    }finally{await task.destroy();}
  }else{
    const bitmap=await createImageBitmap(file);
    try{const c=imageCanvas(bitmap,bitmap.width,bitmap.height);try{return await cropCanvas(c);}finally{c.width=0;c.height=0;}}finally{bitmap.close();}
  }
}
const score=(d:DbEntityDocument)=>eidTypes.has(d.document_type_id)?0:d.document_type_id==='dt_labor'||d.document_type_id==='dt_work_permit'?1:d.document_type_id==='dt_passport'?2:3;
export async function autoEmployeePortrait(employee:DbEmployeeMaster,types:DbDocumentType[],localSources:LocalSource[]=[]):Promise<'saved'|'existing'|'unavailable'>{
  const type=types.find(t=>t.id===photoId&&t.is_active!==false);if(!type)return 'unavailable';
  const getPhoto=()=>documentService.getDocuments({entityType:'Employee',entityId:employee.id,documentTypeId:photoId,pageSize:10});
  const hasPhoto=async()=>(await getPhoto()).documents.some(d=>!d.is_archived&&d.document_type_id===photoId);
  if(await hasPhoto())return 'existing';
  const save=async(file:File)=>{
    if(await hasPhoto())return 'existing' as const;
    const saved=await clientStorageService.uploadDocumentDirectly(file,{entityType:'Employee',entityId:employee.id,entityName:employee.full_name,documentTypeId:type.id,documentTypeName:type.name,description:'Original portrait extracted from verified employee document'});
    if(!saved.document?.id)return 'unavailable' as const;
    window.dispatchEvent(new Event('employee-profile-photo-saved'));return 'saved' as const;
  };
  const rank=(id:string)=>eidTypes.has(id)?0:id==='dt_labor'||id==='dt_work_permit'?1:id==='dt_passport'?2:3;
  // Reuse OCR results already obtained from this upload, without downloading or reading the same documents again.
  for(const item of localSources.filter(s=>sources.has(s.typeId)&&s.side!=='back').sort((a,b)=>rank(a.typeId)-rank(b.typeId))){
    try{
      if(!verifiesPortraitSource(item.text,employee,item.typeId==='dt_passport'))continue;
      const portrait=await extractPortrait(item.file);if(!portrait)continue;
      const status=await save(portrait.file);if(status!=='unavailable')return status;
    }catch{/* Try another verified original. */}
  }
  const docs=(await documentService.getDocuments({entityType:'Employee',entityId:employee.id,pageSize:500})).documents.filter(d=>!d.is_archived&&d.status!=='ARCHIVED'&&d.entity_id===employee.id);
  const candidates=docs.filter(d=>sources.has(d.document_type_id)&&!/^back__/i.test(d.current_file_name||'')).sort((a,b)=>score(a)-score(b)).slice(0,3);
  if(!candidates.length)return 'unavailable';
  const reader=await createFolderReader();
  try{
    for(const d of candidates){
      try{
        const auth=await clientStorageService.getAuthorizedReadUrl(d.id);const r=await fetch(auth.readUrl);if(!r.ok)continue;
        const file=new File([await r.blob()],auth.fileName,{type:auth.mimeType});
        const recognized=await reader.read(file,types);
        const actual=recognized.match?.key.split(':')[0];
        const sameType=actual===d.document_type_id||(['dt_labor','dt_work_permit'].includes(actual||'')&&['dt_labor','dt_work_permit'].includes(d.document_type_id));
        if(!recognized.match||!sameType||recognized.match.key.endsWith(':back')||!verifiesPortraitSource(recognized.text,employee,actual==='dt_passport'))continue;
        const portrait=await extractPortrait(file);if(!portrait)continue;
        const status=await save(portrait.file);if(status!=='unavailable')return status;
      }catch{/* Try another verified document. */}
    }
    return 'unavailable';
  }finally{await reader.close().catch(()=>{});}
}
