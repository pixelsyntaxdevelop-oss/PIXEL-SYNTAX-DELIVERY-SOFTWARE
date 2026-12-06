export const normalizeEid = (value: string) => String(value || '').replace(/\D/g, '');
export const isValidEid = (value: string) => /^784\d{12}$/.test(normalizeEid(value));
export const formatEid = (value: string) => {
  const digits = normalizeEid(value);
  return digits.length === 15 ? digits.replace(/^(\d{3})(\d{4})(\d{7})(\d)$/, '$1-$2-$3-$4') : value;
};
export function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0,10) === value;
}
function dateFrom(value: string): string {
  const m = value.match(/\b(\d{1,2})[./\s-](\d{1,2})[./\s-](\d{4})\b/);
  if (!m) return '';
  const result = m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0');
  return validDate(result) ? result : '';
}
export function parseIdentityText(raw: string) {
  const text = raw.replace(/\r/g, '\n').replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[–—]/g,'-');
  const ids = [...new Set((text.match(/\b784[\s-]*\d{4}[\s-]*\d{7}[\s-]*\d\b/g)||[]).map(normalizeEid))];
  const lines = text.split('\n').map(x=>x.trim()).filter(Boolean);
  let name = '', expiry = '';
  for (const [i,line] of lines.entries()) {
    const n = line.match(/\b(?:full\s+)?name\s*[:：]?\s*([A-Za-z][A-Za-z .'’-]{2,})/i);
    if (n && !name) name = n[1].split(/\b(?:nationality|date of birth|sex|gender|expiry|issue date|signature)\b/i)[0].trim();
    else if (/^(?:full\s+)?name\s*[:：]?\s*$/i.test(line) && !name && /^[A-Za-z][A-Za-z .'’-]{2,}$/.test(lines[i+1]||'')) name = lines[i+1].trim();
    const e = line.match(/\b(?:expiry|expiration|date of expiry|valid until)\s*(?:date)?\s*[:：]?\s*(.*)/i);
    if (e && !expiry) expiry = dateFrom(e[1]) || dateFrom(lines[i+1]||'');
  }
  return { name, eid: ids.length === 1 ? formatEid(ids[0]) : '', expiry, ambiguous: ids.length > 1 };
}
