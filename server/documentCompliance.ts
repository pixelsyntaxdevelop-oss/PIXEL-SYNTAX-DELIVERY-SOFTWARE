import { tenantRows } from './tenantPagination';

export function missingEmployeeDocuments(
  employees: { id: string; full_name: string; employee_code: string }[],
  types: { id: string; name: string }[],
  documents: { entity_id: string; document_type_id: string }[],
) {
  const present = new Map<string, Set<string>>();
  for (const document of documents) {
    let employeeTypes = present.get(document.entity_id);
    if (!employeeTypes) present.set(document.entity_id, employeeTypes = new Set());
    employeeTypes.add(document.document_type_id);
  }
  return employees.map(employee => ({
    id: employee.id, name: employee.full_name, code: employee.employee_code,
    missing: types.filter(type => !present.get(employee.id)?.has(type.id)).map(type => type.name),
  })).filter(row => row.missing.length > 0);
}

export async function loadMissingEmployeeDocuments(db: Parameters<typeof tenantRows>[0], tenant: string, params: URLSearchParams) {
  const requestedPage = Number(params.get('page'));
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const size = 30;
  const [types, employees, documents] = await Promise.all([
    tenantRows(db, 'document_types', tenant, 'id,name', q => q.eq('category', 'EMPLOYEE').eq('is_mandatory', true).eq('is_active', true)),
    tenantRows(db, 'employees', tenant, 'id,full_name,employee_code', q => q.eq('is_archived', false)),
    tenantRows(db, 'entity_documents', tenant, 'id,entity_id,document_type_id', q => q.eq('entity_type', 'Employee').eq('is_archived', false)),
  ]);
  const query = (params.get('search') || '').trim().slice(0, 150).toLowerCase();
  const matching = employees.filter(row => !query || [row.full_name, row.employee_code].some(value =>
    String(value || '').toLowerCase().includes(query)));
  const rows = missingEmployeeDocuments(matching, types, documents)
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return { rows: rows.slice((page - 1) * size, page * size), page, total: rows.length, pageSize: size, requiredTypes: types.length };
}
