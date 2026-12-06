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
    if(typeId==='dt_passport'&&line.length>=28){
      const header=i>0&&/^P<[A-Z<]{3}/.test(lines[i-1]);
      const checkedLine=line.length>=40&&line.length<=46&&/^[A-Z<]{3}$/.test(line.slice(10,13))&&/^[MFX<]$/.test(line[20])&&checksum(line.slice(0,9),line[9])&&checksum(line.slice(13,19),line[19]);
      if(header||checkedLine){value=line.slice(21,27);check=line[27];}
    }
    if(typeId!=='dt_passport'&&i>0&&/^I[<L1]ARE/.test(lines[i-1])&&line.length>=15){value=line.slice(8,14);check=line[14];}
    if(/^\d{6}$/.test(value)&&checksum(value,check)){const d=fmt('20'+value.slice(0,2),value.slice(2,4),value.slice(4,6));if(d)out.add(d);}
  }
  return out.size===1?[...out][0]:'';
}
export const validatedPassportMrzExpiry=(text:string)=>mrzExpiry(clean(text),'dt_passport');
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


export type OCRWord={text:string;confidence?:number;bbox:{x0:number;y0:number;x1:number;y1:number}};
type Rect={x0:number;y0:number;x1:number;y1:number};
const centerX=(r:Rect)=>(r.x0+r.x1)/2;
const centerY=(r:Rect)=>(r.y0+r.y1)/2;
const height=(r:Rect)=>Math.max(1,r.y1-r.y0);
const boxOf=(ws:OCRWord[]):Rect=>({x0:Math.min(...ws.map(w=>w.bbox.x0)),y0:Math.min(...ws.map(w=>w.bbox.y0)),x1:Math.max(...ws.map(w=>w.bbox.x1)),y1:Math.max(...ws.map(w=>w.bbox.y1))});
/** Link the OCR date to its printed label, including UAE visa layouts in which
 * values appear above labels, rather than guessing from chronological order. */
export function extractSpatialExpiry(words:OCRWord[]):string{
  const usable=words.filter(w=>w.text.trim()&&w.bbox&&height(w.bbox)>2);
  const rows:OCRWord[][]=[];
  for(const word of [...usable].sort((a,b)=>centerY(a.bbox)-centerY(b.bbox)||a.bbox.x0-b.bbox.x0)){
    const row=rows.find(r=>Math.abs(centerY(boxOf(r))-centerY(word.bbox))<=Math.max(height(boxOf(r)),height(word.bbox))*.5);
    if(row)row.push(word);else rows.push([word]);
  }
  const labels:{kind:'expiry'|'other';box:Rect}[]=[];
  const dateBoxes:{date:string;box:Rect;confidence:number}[]=[];
  const token=(s:string)=>clean(s).toLowerCase().replace(/[^a-z]/g,'');
  for(const row of rows){
    row.sort((a,b)=>a.bbox.x0-b.bbox.x0);
    for(let i=0;i<row.length;i++){
      const w=row[i], t=token(w.text), next=token(row[i+1]?.text||'');
      const expiry=/^(?:expiry|expiration|expire|expires|expirydat[e]?|expirat[i]?on)$/.test(t)||(t==='valid'&&/^(until|to|till|through)$/.test(next));
      const other=/^(?:issue|issued|issuance|birth|dob|issuedate|birthdate)$/.test(t);
      if((expiry||other)&&(w.confidence??100)>=25)labels.push({kind:expiry?'expiry':'other',box:w.bbox});
      for(let n=1;n<=4&&i+n<=row.length;n++){
        const group=row.slice(i,i+n);
        if(group.some((v,j)=>j>0&&v.bbox.x0-group[j-1].bbox.x1>3*Math.max(height(v.bbox),height(group[j-1].bbox))))break;
        const raw=clean(group.map(w=>w.text).join(' ')).trim().replace(/^[(:]+|[),;:]+$/g,'');
        // The complete token group must be a date, not a label or a different numeric field.
        if(!/^(?:\d{1,4}[.\/\s-]+\d{1,2}[.\/\s-]+\d{1,4}|\d{1,2}[.\/\s-]*[A-Za-z]{3,9}[.\/\s-]*\d{2,4})$/.test(raw))continue;
        const ds=dates(raw);if(ds.length!==1)continue;
        const confidence=group.reduce((a,w)=>a+(w.confidence??100),0)/group.length;
        if(confidence<10)continue;
        const box=boxOf(group);
        if(!dateBoxes.some(d=>d.date===ds[0]&&Math.abs(centerX(d.box)-centerX(box))<5&&Math.abs(centerY(d.box)-centerY(box))<5))dateBoxes.push({date:ds[0],box,confidence});
      }
    }
  }
  const score=(label:Rect,date:Rect)=>{
    const h=Math.max(height(label),height(date)),dx=Math.abs(centerX(label)-centerX(date)),dy=Math.abs(centerY(label)-centerY(date));
    const labelW=label.x1-label.x0,dateW=date.x1-date.x0;
    if(dy<=h*.75&&date.x0>=label.x0&&date.x0-label.x1<=h*13)return 1+Math.max(0,date.x0-label.x1)/h*.35+dy/h;
    const overlap=Math.max(0,Math.min(date.x1,label.x1)-Math.max(date.x0,label.x0));
    if(dy<=h*4.2&&overlap>=Math.min(labelW,dateW)*.28&&dx<Math.max(labelW,dateW)*.85)return dy/h+dx/Math.max(labelW,dateW)*1.8;
    return Infinity;
  };
  const selected=new Set<string>();
  // Some UAE visas print two horizontally ordered values to the left/above
  // two labels. Map the complete paired row only when both labels and both
  // date tokens are present, not merely because one date is newer.
  for(const expiry of labels.filter(l=>l.kind==='expiry')){
    const labelRow=labels.filter(l=>Math.abs(centerY(l.box)-centerY(expiry.box))<=Math.max(height(l.box),height(expiry.box))*.8).sort((a,b)=>centerX(a.box)-centerX(b.box));
    if(labelRow.length<2||labelRow.length>3||labelRow.filter(l=>l.kind==='expiry').length!==1||!labelRow.some(l=>l.kind==='other'))continue;
    for(const anchor of dateBoxes){
      const h=Math.max(height(expiry.box),height(anchor.box));
      if(Math.abs(centerY(anchor.box)-centerY(expiry.box))>h*4.2)continue;
      const dateRow=dateBoxes.filter(d=>Math.abs(centerY(d.box)-centerY(anchor.box))<=Math.max(height(d.box),height(anchor.box))*.65).sort((a,b)=>centerX(a.box)-centerX(b.box));
      if(dateRow.length!==labelRow.length)continue;
      const offsets=labelRow.map((label,i)=>centerX(label.box)-centerX(dateRow[i].box));
      const spread=Math.max(...offsets)-Math.min(...offsets);
      const typicalWidth=Math.max(...dateRow.map(d=>d.box.x1-d.box.x0));
      if(spread>typicalWidth*1.2)continue;
      const matched=dateRow[labelRow.indexOf(expiry)];
      if(matched?.confidence>=45)selected.add(matched.date);
    }
  }
  if(selected.size>1)return '';
  for(const label of labels.filter(l=>l.kind==='expiry')){
    const candidates=dateBoxes.map(d=>({...d,score:score(label.box,d.box)})).filter(d=>{
      if(!Number.isFinite(d.score)||d.confidence<45)return false;
      // A nearer issue/birth label rules out that date for this expiry field.
      return !labels.some(l=>l.kind==='other'&&score(l.box,d.box)+.25<d.score);
    }).sort((a,b)=>a.score-b.score);
    if(!candidates.length)continue;
    const best=candidates[0];
    if(candidates.some(d=>d.date!==best.date&&d.score<best.score+.55))continue;
    selected.add(best.date);
  }
  return selected.size===1?[...selected][0]:'';
}
