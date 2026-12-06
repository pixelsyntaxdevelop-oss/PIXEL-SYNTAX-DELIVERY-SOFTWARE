// Local-only classification. No document bytes leave the browser until Save All.
export type FolderDocType = { id: string; name: string; code?: string };
export type FolderSlot = 'file' | 'pdf' | 'front' | 'back';
export type FolderMatch = { key: string; label: string };
export const folderHasSides = (id: string) => ['dt_eid', 'dt_emirates_id', 'dt_dl', 'dt_license', 'dt_mulkiya'].includes(id);
const normalize = (value: string) => value.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2').replace(/[^a-z0-9]+/g, ' ').trim();
const aliases: Record<string, string[]> = {
  dt_eid: ['emirates id', 'emiratesid', 'eid', 'e id', 'emirates identity card', 'uae id'],
  dt_passport: ['passport', 'pass port', 'passport copy'],
  dt_labor: ['labor card', 'labour card', 'laborcard', 'labourcard', 'work permit', 'mohre card', 'labour permit', 'labor permit', 'labour', 'labor'],
  dt_visa: ['visa', 'residence permit', 'residency permit', 'residence visa', 'residency visa'],
  dt_dl: ['driving license', 'driving licence', 'drivinglicense', 'drivinglicence', 'driver license', 'driver licence', 'dl'],
};
const contains = (value: string, phrase: string) => (' ' + value + ' ').includes(' ' + phrase + ' ');
const candidates = (name: string, types: FolderDocType[]) => {
  const value = normalize(name);
  return types.filter(type => {
    const standard = aliases[type.id] || [];
    const names = [normalize(type.name), ...standard].filter(n => n.length >= 2 && !['id', 'document', 'other', 'other document', 'card', 'file'].includes(n));
    return names.some(n => contains(value, n));
  });
};
const strongTextTypes = (text: string, types: FolderDocType[]) => {
  const normalized = normalize(text);
  const ids = [
    [ 'dt_eid', /\b(?:emirates (?:identity|id) card|united arab emirates identity card|federal authority for identity citizenship customs and port security.*identity card)\b/ ],
    [ 'dt_passport', /\bp [a-z]{3} [a-z]+.*\bpassport\b|\bpassport\b.*\b(?:date of birth|nationality)\b.*\b(?:place of birth|issuing authority)\b/ ],
    [ 'dt_labor', /\b(?:electronic work permit|labour card|labor card|work permit card)\b/ ],
    [ 'dt_visa', /\b(?:residence permit|residency permit|residence visa|entry permit)\b/ ],
    [ 'dt_dl', /\b(?:driving licen[cs]e|driver licen[cs]e)\b/ ],
  ] as const;
  return types.filter(t => ids.some(([id, pattern]) => id === t.id && pattern.test(normalized)));
};
export function matchFolderDocument(name: string, mime: string, types: FolderDocType[], pdfText = ''): FolderMatch | undefined {
  const stem = normalize(name.replace(/\.[^.]+$/, ''));
  const named = candidates(stem, types);
  // Never resolve conflicting filename labels by guessing.
  if (named.length > 1) return;
  const matched = named.length ? named : strongTextTypes(pdfText, types);
  if (matched.length !== 1) return;
  const type = matched[0];
  let slot: FolderSlot = 'file';
  if (folderHasSides(type.id)) {
    if (mime === 'application/pdf') slot = 'pdf';
    else {
      const front = /\b(?:front|obverse|recto)\b/.test(stem);
      const back = /\b(?:back|rear|reverse|verso)\b/.test(stem);
      if (front === back) return; // No implicit front/back assignment.
      slot = front ? 'front' : 'back';
    }
  }
  return { key: type.id + ':' + slot, label: type.name + (slot === 'file' ? '' : ' — ' + slot.toUpperCase()) };
}
export function folderSlotConflicts(a: string, b: string): boolean {
  const [typeA, slotA] = a.split(':');
  const [typeB, slotB] = b.split(':');
  return typeA === typeB && (slotA === slotB || slotA === 'pdf' || slotB === 'pdf');
}
export function folderMime(file: { name: string; type: string }): string {
  const extension = file.name.toLowerCase().split('.').pop();
  const expected = extension === 'pdf' ? 'application/pdf' : extension === 'png' ? 'image/png' : extension === 'jpg' || extension === 'jpeg' ? 'image/jpeg' : '';
  return expected && (!file.type || file.type === expected || file.type === 'application/octet-stream') ? expected : '';
}

/** Auto import trusts the document content, never a generic filename. */
type Kind = 'eid'|'passport'|'labor'|'work'|'visa'|'license'|'insurance'|'contract'|'medical'|'noc'|'offer'|'police'|'training'|'wps';
const kindIds: Record<Kind,string[]> = {
  eid:['dt_eid','dt_emirates_id'],passport:['dt_passport'],labor:['dt_labor'],work:['dt_work_permit','dt_labor'],
  visa:['dt_visa'],license:['dt_dl','dt_license'],insurance:['dt_insurance','dt_employee_insurance'],
  contract:['dt_contract','dt_employee_contract'],medical:['dt_medical'],noc:['dt_noc'],offer:['dt_offer'],police:['dt_police'],training:['dt_training'],wps:['dt_wps']
};
export function readFolderEids(text:string):string[] {
  const values = new Set<string>();
  for(const m of text.matchAll(/784[\s-]*\d{4}[\s-]*\d{7}[\s-]*\d/g)) values.add(m[0].replace(/\D/g,''));
  return [...values];
}
export function matchFolderContent(text:string,mime:string,types:FolderDocType[]):FolderMatch|undefined {
  const t=normalize(text); const raw=text.toUpperCase().replace(/\s/g,'');
  const re=(p:RegExp)=>p.test(t);
  const found: {kind:Kind; side?:'front'|'back'}[]=[];
  const add=(kind:Kind,side?:'front'|'back')=>found.push({kind,side});
  const passportMrz=/P<[A-Z<]{3}[A-Z<]{4,}/.test(raw);
  const eidMrz=/I[L1]ARE[0-9A-Z<]{10,}/.test(raw);
  const eidTitle=re(/\b(?:resident identity card|citizen identity card|emirates identity card|emirates id card|united arab emirates identity card|identity card)\b/);
  const eidFront=eidTitle && re(/\b(?:id number|identity number|date of birth|expiry date)\b/) && (readFolderEids(text).length>0 || re(/\b(?:united arab emirates|federal authority)\b/));
  const eidBack=eidMrz || (re(/\bcard number\b/) && re(/\b(?:issuing place|occupation|employer)\b/) && (readFolderEids(text).length>0 || re(/\b(?:issuing place|uae)\b/)));
  const visa=re(/\b(?:residence permit|residency permit|residence visa|entry permit|residency visa|e residency)\b/);
  const contract=re(/\b(?:employment contract|labour contract|labor contract|job contract)\b/);
  const work=re(/\b(?:electronic work permit|work permit number|work permit card|work permit)\b/);
  const labor=re(/\b(?:labour card|labor card|labour card number|labor card number)\b/);
  const license=re(/\b(?:driving licen[cs]e|driver licen[cs]e)\b/);
  const licenseBack=re(/\b(?:traffic code|traffic file|licen[cs]e number)\b/) && re(/\b(?:vehicle categories|vehicle category|category of vehicles|permitted vehicles|licen[cs]e category)\b/);
  if(eidFront||eidBack) {
    if(eidFront&&eidBack&&mime!=='application/pdf')return;
    add('eid',eidFront?'front':'back');
  }
  if(visa)add('visa');
  if(contract)add('contract');
  else if(labor)add('labor');
  else if(work && !visa)add('work');
  // Visa/permit forms often reference passport details; a passport requires its own MRZ or biographical heading.
  if(passportMrz || (!visa&&!contract&&!work&&!labor&&re(/\bpassport\b/)&&re(/\b(?:date of birth|birth date)\b/)&&re(/\b(?:nationality|place of birth|issuing authority)\b/)&&re(/\b(?:passport no|passport number|date of issue|surname)\b/)))add('passport');
  if(license||licenseBack)add('license',licenseBack&&!re(/\b(?:name|date of birth|expiry date)\b/)?'back':'front');
  if(re(/\b(?:health insurance|medical insurance|insurance card|healthcare insurance)\b/) && !contract)add('insurance');
  if(re(/\b(?:medical fitness certificate|medical fitness examination|medical fitness result)\b/))add('medical');
  if(re(/\bno objection certificate\b/))add('noc');
  if(re(/\b(?:job offer|offer letter)\b/) && !contract)add('offer');
  if(re(/\b(?:police clearance certificate|good conduct certificate)\b/))add('police');
  if(re(/\b(?:training certificate|certificate of training)\b/))add('training');
  if(re(/\b(?:wage protection system|wps salary file)\b/))add('wps');
  if(found.length!==1)return;
  const {kind,side}=found[0];
  const type=kindIds[kind].map(id=>types.find(t=>t.id===id)).find(Boolean);
  if(!type)return;
  const slot=folderHasSides(type.id)?(mime==='application/pdf'?'pdf':side):'file';
  if(!slot)return;
  return {key:type.id+':'+slot,label:type.name+(slot==='file'?'':' — '+slot.toUpperCase())};
}
