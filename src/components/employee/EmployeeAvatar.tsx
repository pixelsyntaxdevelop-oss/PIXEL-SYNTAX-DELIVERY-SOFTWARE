import React,{useEffect,useState} from 'react';
import type { DbEmployeeMaster } from '../../types/database';
import { documentService } from '../../services/documentService';
import { clientStorageService } from '../../services/fileStorageService';

export function EmployeeAvatar({employee}:{employee:DbEmployeeMaster}) {
  const [photo,setPhoto]=useState('');
  useEffect(()=>{
    let active=true;
    const load=async()=>{
      setPhoto('');
      try{
        const result=await documentService.getDocuments({entityType:'Employee',entityId:employee.id,documentTypeId:'dt_photo',pageSize:10});
        const doc=result.documents.find(d=>!d.is_archived&&d.entity_id===employee.id&&d.document_type_id==='dt_photo');
        if(!doc)return;
        const file=await clientStorageService.getAuthorizedReadUrl(doc.id);
        if(active&&/^image\/(?:jpeg|png)$/.test(file.mimeType)&&file.readUrl.startsWith('data:image/'))setPhoto(file.readUrl);
      }catch{/* A missing/unauthorized photo keeps initials, never a stock portrait. */}
    };
    void load();
    window.addEventListener('employee-profile-photo-saved',load);
    return()=>{active=false;window.removeEventListener('employee-profile-photo-saved',load);};
  },[employee.id,employee.photo,employee.updated_at]);
  return photo?<img src={photo} alt={employee.full_name||'Employee'} className="w-full h-full object-cover" onError={()=>setPhoto('')}/>:<span>{(employee.first_name||employee.full_name||'E')[0].toUpperCase()}</span>;
}
