import { readFolderEids } from './folderDocumentMatching';
export type Box={x:number;y:number;width:number;height:number};
export type Detected={box:Box;score:number};
const normalizedName=(s:string)=>s.toUpperCase().replace(/[^A-Z0-9]+/g,' ').trim().split(/\s+/).filter(x=>x.length>=2);
/** Identity is matched on document text only, never on facial appearance. */
export function verifiesPortraitSource(text:string,employee:{full_name:string;emirates_id_number?:string|null;passport_number?:string|null},passport=false){
  if(passport&&employee.passport_number){
    const expectedPassport=employee.passport_number.toUpperCase().replace(/[^A-Z0-9]/g,'');
    if(expectedPassport.length>=5&&!text.toUpperCase().replace(/[^A-Z0-9]/g,'').includes(expectedPassport))return false;
  }
  const ids=readFolderEids(text);
  const expected=String(employee.emirates_id_number||'').replace(/\D/g,'');
  if(ids.length>1)return false;
  if(expected.length===15&&ids.length===1)return ids[0]===expected;
  const name=normalizedName(employee.full_name||'');
  const source=new Set(normalizedName(text));
  return name.length>=2&&name.every(n=>source.has(n));
}
export function dominantPortrait(faces:Detected[],width:number,height:number):Box|undefined {
  const usable=faces.filter(x=>x.score>=.55&&x.box.width>=45&&x.box.height>=45&&x.box.width>=width*.035&&x.box.height>=height*.035)
    .sort((a,b)=>b.box.width*b.box.height-a.box.width*a.box.height);
  if(!usable.length)return;
  const a=usable[0].box,b=usable[1]?.box;
  if(b&&a.width*a.height<2.2*b.width*b.height)return;
  // The detector locates the portrait only. Keep the original pixels, including hair and shoulders,
  // with a narrow margin to avoid including surrounding identity-card text.
  const w=Math.min(width,a.width*1.38),h=Math.min(height,a.height*1.62);
  const x=Math.max(0,Math.min(width-w,a.x+a.width/2-w/2));
  const y=Math.max(0,Math.min(height-h,a.y-a.height*.24));
  return {x,y,width:w,height:h};
}
