import { validDate } from '../employee/eidIdentity';

// Only explicit expiry labels or a checksum-verified machine-readable expiry are used.
// Never guess expiry from birth, issue, or the latest date on an unlabelled document.
const clean = (value: string) => value.replace(/[٠-٩]/g,d=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[۰-۹]/g,d=>String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[–—]/g,'-').replace(/\r/g,'\n');
const month:Record<string,string>={JAN:'01',FEB:'02',MAR:'03',APR:'04',MAY:'05',JUN:'06',JUL:'07',AUG:'08',SEP:'09',OCT:'10',NOV:'11',DEC:'12'};
const fmt=(y:string,m:string,d:string)=>{const s=y+'-'+m.padStart(2,'0')+'-'+d.padStart(2,'0');return validDate(s)&&Number(y)>=1990&&Number(y)<=2099?s:'';};
function dates(value:string):string[]{
  const found=new Set<string>();
  const add=(v:string)=>{if(v)found.add(v)};
  for(const m of value.matchAll(/\b(19\d{2}|20\d{2})[./\s-]+(\d{1,2})[./\s-]+(\d{1,2})\b/g))add(fmt(m[1],m[2],m[3]));
  for(const m of value.matchAll(/\b(\d{1,2})[./\s-]+(\d{1,2})[./\s-]+(19\d{2}|20\d{2})\b/g))add(fmt(m[3],m[2],m[1]));
  for(const m of value.matchAll(/\b(\d{1,2})[.\s/-]*([A-Za-z]{3,9})[.\s/-]*(19\d{2}|20\d{2})\b/g)){const mm=month[m[2].slice(0,3).toUpperCase()];if(mm)add(fmt(m[3],mm,m[1]));}
  for(const m of value.matchAll(/\b(\d{1,2})[.\s/-]+([A-Za-z]{3})[.\s/-]+(\d{2})\b/g)){const mm=month[m[2].toUpperCase()];if(mm)add(fmt('20'+m[3],mm,m[1]));}
  return [...found];
}
const expiryLabel=/\b(?:date\s+of\s+expir[ey]|date\s+of\s+expiration|expir[ey](?:\s+date)?|expiration(?:\s+date)?|valid(?:ity)?\s+(?:until|to|through|till)|valid\s+up\s+to|expires(?:\s+on)?|end\s+of\s+validity)\b|تاريخ\s+(?:الانتهاء|انتهاء\s+الصلاحية)|صالح\s+(?:لغاية|حتى)/gi;
const boundary=/\b(?:date\s+of\s+(?:birth|issue)|birth\s+date|issued?\s+(?:on|date)|issue\s+date|nationality|passport\s+(?:no|number)|document\s+number|sex|gender|place\s+of|name)\b|تاريخ\s+(?:الميلاد|الإصدار)/i;
const weights=[7,3,1];
function checksum(value:string,check:string){if(!/^\d$/.test(check))return false;return [...value].reduce((sum,c,i)=>sum+(c==='<'?0:c>='0'&&c<='9'?Number(c):c.charCodeAt(0)-55)*weights[i%3],0)%10===Number(check);}
function mrzExpiry(text:string,typeId:string):string{
  if(!['dt_passport','dt_eid','dt_emirates_id'].includes(typeId))return '';
  const lines=text.toUpperCase().split('\n').map(s=>s.replace(/\s/g,'').replace(/[«‹]/g,'<')).filter(Boolean);
  const out=new Set<string>();
  for(let i=0;i<lines.length;i++){
    const line=lines[i];
    // TD3 passport second line follows its P< header. TD1 ID second line follows I< or ILARE.
    let value='',check='';
    if(typeId==='dt_passport'&&i>0&&/^P<[A-Z<]{3}/.test(lines[i-1])&&line.length>=28){value=line.slice(21,27);check=line[27];}
    if(typeId!=='dt_passport'&&i>0&&/^I[<L1]ARE/.test(lines[i-1])&&line.length>=15){value=line.slice(8,14);check=line[14];}
    if(/^\d{6}$/.test(value)&&checksum(value,check)){const d=fmt('20'+value.slice(0,2),value.slice(2,4),value.slice(4,6));if(d)out.add(d);}
  }
  return out.size===1?[...out][0]:'';
}
export function extractDocumentExpiry(text:string,typeId:string):string{
  const source=clean(text);
  const found=new Set<string>();
  for(const label of source.matchAll(expiryLabel)){
    const start=(label.index||0)+label[0].length;
    // OCR labels may be on one line and their date on the following line.
    const following=source.slice(start,start+120).split('\n').slice(0,3).join('\n');
    const nextLabel=following.search(new RegExp(expiryLabel.source,'i'));
    const segment=(nextLabel>=0?following.slice(0,nextLabel):following).split(boundary)[0];
    const ds=dates(segment);
    if(ds.length>1)return '';
    if(ds.length===1)found.add(ds[0]);
  }
  const mrz=mrzExpiry(source,typeId);
  if(mrz)found.add(mrz);
  return found.size===1?[...found][0]:'';
}
export const requiresScannedExpiry=(type:{id:string;requires_expiry?:boolean|null})=>type.id!=='dt_photo'&&(type.requires_expiry===true||['dt_eid','dt_emirates_id','dt_passport','dt_visa','dt_labor','dt_work_permit','dt_dl','dt_license','dt_employee_insurance','dt_insurance'].includes(type.id));
export function expiryStatusText(date:string, now=new Date()):string {
  if(!validDate(date))return 'Expiry not found';
  // UAE calendar day, matching document monitoring rather than rounding remaining hours.
  const today=new Date(now.getTime()+4*3600000).toISOString().slice(0,10);
  const days=Math.round((Date.parse(date)-Date.parse(today))/86400000);
  return days<0?'Expired ('+Math.abs(days)+' days ago)':days===0?'Expires today':days<=30?'Expiring soon ('+days+' days left)':'Valid ('+days+' days left)';
}
