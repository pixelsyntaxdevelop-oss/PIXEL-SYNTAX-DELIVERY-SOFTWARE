import { clientStorageService } from '../../services/fileStorageService';
import { createFolderReader } from './folderDocumentOCR';
import { requiresScannedExpiry } from './documentExpiry';
import type { DbEntityDocument, DbDocumentType } from '../../types/database';

export async function scanSavedExpiryDates(
  documents:DbEntityDocument[], types:DbDocumentType[],
  onProgress:(done:number,total:number,saved:number)=>void=()=>{},
  cancelled:()=>boolean=()=>false,
){
  const eligible=documents.filter(d=>!d.is_archived&&!d.expiry_date&&d.document_type_id!=='dt_photo'&&types.some(t=>t.id===d.document_type_id&&requiresScannedExpiry(t)));
  let saved=0,done=0,unreadable=0,failed=0;
  const reader=await createFolderReader();
  const updated:DbEntityDocument[]=[];
  try{
    for(const d of eligible){
      if(cancelled())break;
      try{
        const auth=await clientStorageService.getAuthorizedReadUrl(d.id);
        const resp=await fetch(auth.readUrl);
        if(!resp.ok)throw new Error('Saved document unavailable');
        const expected=types.find(t=>t.id===d.document_type_id);
        const file=new File([await resp.blob()],(expected?.name||'')+' '+auth.fileName,{type:auth.mimeType});
        const scan=await reader.read(file,types);
        if(cancelled())break;
        const type=scan.match?.key.split(':')[0];
        const sameType=type===d.document_type_id||(['dt_labor','dt_work_permit'].includes(type||'')&&['dt_labor','dt_work_permit'].includes(d.document_type_id));
        if(sameType&&scan.expiry){
          const result=await clientStorageService.updateDocumentExpiry(d.id,scan.expiry,true);
          if(result.expiry_date){updated.push(result);saved++;}
          else unreadable++;
        }else unreadable++;
      }catch{failed++;}
      finally{done++;onProgress(done,eligible.length,saved);}
    }
    return {saved,done,unreadable,failed,updated};
  }finally{await reader.close().catch(()=>{});}
}
