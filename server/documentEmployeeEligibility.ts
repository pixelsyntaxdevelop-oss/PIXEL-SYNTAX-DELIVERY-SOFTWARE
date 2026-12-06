import { resolveCanonicalEmployeeStatus } from './canonicalStatus';

export function isDocumentUploadEmployeeEligible(employee: any): boolean {
  if (!employee || employee.is_archived === true) return false;
  // Current working status overrides any older status value.
  const raw = [employee.current_status, employee.status, employee.working_status]
    .map(value => String(value ?? '').trim()).find(Boolean) || '';
  if (/^(cancel|canceled|cancellation)$/i.test(raw)) return false;
  const canonical = resolveCanonicalEmployeeStatus(raw);
  return canonical !== 'Exited' && canonical !== 'Terminated' && canonical !== 'Absconding';
}

// Former employees must not use up the result limit.
export async function collectDocumentUploadEmployees(
  fetchPage: (afterId?: string) => Promise<any[]>,
  limit = 30,
  pageSize = 100,
): Promise<any[]> {
  const selected: any[] = [];
  let afterId: string | undefined;
  while (selected.length < limit) {
    const page = await fetchPage(afterId);
    for (const employee of page) {
      if (isDocumentUploadEmployeeEligible(employee)) selected.push(employee);
      if (selected.length >= limit) return selected;
    }
    if (page.length < pageSize) return selected;
    const next = String(page[page.length - 1]?.id || '');
    if (!next || next === afterId) throw new Error('Employee document search pagination failed');
    afterId = next;
  }
  return selected;
}
