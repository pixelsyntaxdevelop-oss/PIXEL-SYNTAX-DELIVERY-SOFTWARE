// Local-only classification. No document bytes leave the browser until Save All.
export type FolderDocType = { id: string; name: string; code?: string };
export type FolderSlot = 'file' | 'pdf' | 'front' | 'back';
export type FolderMatch = { key: string; label: string };
export const folderHasSides = (id: string) => ['dt_eid', 'dt_dl', 'dt_mulkiya'].includes(id);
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
