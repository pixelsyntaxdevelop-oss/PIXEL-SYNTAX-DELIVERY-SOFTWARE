export type PassportExpiryFilter = 'all' | 'missing' | 'unknown' | 'expired' | 'due' | 'valid';

export function dubaiDate(now = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Dubai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function passportExpiryStatus(number: string | null | undefined, expiry: string | null | undefined, today: string): Exclude<PassportExpiryFilter, 'all'> {
  if (!number || ['Not Provided', '—'].includes(number.trim())) return 'missing';
  if (!expiry || !/^\d{4}-\d{2}-\d{2}$/.test(expiry)) return 'unknown';
  const expires = Date.parse(expiry);
  if (!Number.isFinite(expires) || new Date(expires).toISOString().slice(0, 10) !== expiry) return 'unknown';
  const days = (expires - Date.parse(today)) / 86_400_000;
  return days < 0 ? 'expired' : days <= 30 ? 'due' : 'valid';
}

export function isPassportDocument(
  document: { document_type_id: string; document_type_name?: string },
  catalog: { id: string; code?: string; name?: string }[] = [],
) {
  const normalize = (value: string) => value.toUpperCase().replace(/[^A-Z]/g, '');
  const type = catalog.find(item => item.id === document.document_type_id);
  const passportCodes = ['PASSPORT', 'PASSPORTCOPY', 'EMPLOYEEPASSPORT', 'PASSPORTSCAN', 'PIXELSMARTPASSPORT'];
  return ['DTPASSPORT', 'DTPIXELSMARTPASSPORT'].includes(normalize(document.document_type_id)) ||
    [type?.code, type?.name, document.document_type_name].some(value => value && passportCodes.includes(normalize(value)));
}
