import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { missingEmployeeDocuments } from '../server/documentCompliance';
import { smartEmployeePath, smartEmployeeRequest, verifiedVaultEmployee } from '../server/smartEmployeeRoutes';
import { dubaiDate, isPassportDocument, passportExpiryStatus } from '../src/lib/documentCompliance';
import type { AuthSession } from '../worker';
import type { SupabaseClient } from '@supabase/supabase-js';

const alice = { id: 'alice', full_name: 'Synthetic Alice Example', employee_code: 'TEST001',
  emirates_id_number: '784-1990-0000000-1', passport_number: 'ZX0000000', date_of_birth: '1990-01-01' };
const evidence = { fullName: alice.full_name, emiratesId: '784199000000001', passportNumber: 'ZX0000000', dateOfBirth: alice.date_of_birth };

test('auto-link requires a unique identifier match and consistent signed evidence', () => {
  assert.equal(verifiedVaultEmployee(evidence, [alice, { ...alice, id: 'other', emirates_id_number: '', passport_number: '' }]).id, 'alice');
  assert.throws(() => verifiedVaultEmployee({ fullName: alice.full_name }, [alice]), /No employee matches/);
  assert.throws(() => verifiedVaultEmployee(evidence, [alice, { ...alice, id: 'other' }]), /More than one/);
  assert.throws(() => verifiedVaultEmployee(evidence, [alice, { ...alice, id: 'other', emirates_id_number: '' }]), /More than one/);
  assert.throws(() => verifiedVaultEmployee({ ...evidence, dateOfBirth: '1991-01-01' }, [alice]), /Conflicting/);
  assert.throws(() => verifiedVaultEmployee({ ...evidence, fullName: 'Different Synthetic Person' }, [alice]), /Conflicting/);
});

test('existing bytes in the tenant are rejected before contacting the extraction provider', async () => {
  const filters = new Map<string, unknown>();
  const query = {
    select: () => query,
    eq: (key: string, value: unknown) => { filters.set(key, value); return query; },
    limit: async () => ({ data: [{ id: 'synthetic-existing-file' }] }),
  };
  const db = { from: (table: string) => { assert.equal(table, 'document_files'); return query; } } as unknown as SupabaseClient;
  const body = new FormData();
  body.append('file', new File(['%PDF-1.7\n'], 'synthetic.pdf', { type: 'application/pdf' }));
  const url = 'https://localhost' + smartEmployeePath + '/extract?vault=1';
  const session = { tenantId: 'company_pixel_syntax', userId: 'synthetic-reviewer' } as AuthSession;
  const env = { PIXEL_SMART_UPLOAD_ENABLED: 'true', PIXEL_SMART_UPLOAD_GEMINI_KEY: 'unused-test-value',
    PIXEL_SMART_UPLOAD_SIGNING_KEY: 'synthetic-test-key-no-access-000000' };
  assert.equal((await smartEmployeeRequest(new Request(url, { body, method: 'POST' }), env, db, session, true, false)).status, 403);
  assert.equal((await smartEmployeeRequest(new Request(url, { body, method: 'POST' }), env, db, session, false, true)).status, 409);
  assert.equal(filters.get('tenant_id'), session.tenantId);
  assert.match(String(filters.get('checksum')), /^[a-f\d]{64}$/);
});

test('mandatory document report only credits matching employee and type', () => {
  const types = [{ id: 'passport', name: 'Passport' }, { id: 'id', name: 'Emirates ID' }];
  const bob = { ...alice, id: 'bob', full_name: 'Synthetic Bob Example' };
  const rows = missingEmployeeDocuments([alice, bob], types, [
    { entity_id: 'different-employee', document_type_id: 'id' },
    { entity_id: 'alice', document_type_id: 'passport' },
    { entity_id: 'bob', document_type_id: 'passport' },
    { entity_id: 'bob', document_type_id: 'id' },
  ]);
  assert.deepEqual(rows, [{ id: 'alice', name: alice.full_name, code: alice.employee_code, missing: ['Emirates ID'] }]);
});

test('passport expiry boundaries use the Dubai calendar and distinguish missing numbers and dates', () => {
  const today = dubaiDate(new Date('2027-01-01T20:01:00Z'));
  assert.equal(today, '2027-01-02');
  assert.equal(passportExpiryStatus('', '2027-01-03', today), 'missing');
  assert.equal(passportExpiryStatus('ZZ0000000', '2027-02-30', today), 'unknown');
  assert.equal(passportExpiryStatus('ZZ0000000', '2027-01-01', today), 'expired');
  assert.equal(passportExpiryStatus('ZZ0000000', '2027-01-02', today), 'due');
  assert.equal(passportExpiryStatus('ZZ0000000', '2027-02-01', today), 'due');
  assert.equal(passportExpiryStatus('ZZ0000000', '2027-02-02', today), 'valid');
  assert.ok(isPassportDocument({ document_type_id: 'dt_passport', document_type_name: 'Passport' }));
  assert.ok(isPassportDocument({ document_type_id: 'dt_pixel_smart_passport' }));
  assert.ok(isPassportDocument({ document_type_id: 'tenant-custom', document_type_name: 'Travel identity' },
    [{ id: 'tenant-custom', code: 'PASSPORT_COPY' }]));
  assert.ok(!isPassportDocument({ document_type_id: 'dt_visa', document_type_name: 'Residence visa' }));
});

test('the Worker rejects missing-report and version-history requests without document permissions', async () => {
  const { default: worker } = await import('../worker');
  const now = new Date();
  const db = {
    from(table: string) {
      assert.ok(['user_sessions', 'profiles'].includes(table));
      const query = {
        select: () => query, eq: () => query,
        maybeSingle: async () => ({ data: table === 'profiles' ? { role: 'VIEWER', status: 'ACTIVE', allowed_modules: ['ALL'] } :
          { tenant_id: 'company_pixel_syntax', user_id: 'synthetic-viewer', role: 'VIEWER',
            created_at: now.toISOString(), expires_at: new Date(+now + 60_000).toISOString() } }),
      };
      return query;
    },
  };
  for (const path of ['/api/erp/documents/missing-employees', '/api/erp/documents/synthetic/versions', '/api/erp/documents']) {
    const url = 'https://localhost' + path;
    assert.equal((await worker.fetch(new Request(url), { mockSupabase: db }, {})).status, 401);
    assert.equal((await worker.fetch(new Request(url, { headers: { Authorization: 'Bearer synthetic' } }), { mockSupabase: db }, {})).status, 403);
    assert.equal((await worker.fetch(new Request(url, { headers: { Authorization: 'Bearer synthetic', 'x-tenant-id': 'other_tenant' } }), { mockSupabase: db }, {})).status, 403);
  }
});

test('a vault classification binds the signature to the matching employee and original bytes', async t => {
  const bytes = new File(['%PDF-1.7\nsynthetic document'], 'unrelated-name.pdf', { type: 'application/pdf' });
  const signedFields = Object.fromEntries(Object.entries(evidence).map(([key, value]) => [key, { value, confidence: 'high' }]));
  t.mock.method(globalThis, 'fetch', async () => Response.json({ candidates: [{ content: { parts: [{
    text: JSON.stringify({ kind: 'passport', side: 'unspecified', fields: signedFields }),
  }] } }] }));
  const tenant = 'company_pixel_syntax';
  const bob = { ...alice, id: 'bob', full_name: 'Synthetic Bob Example' };
  const filtersByTable: [string, Map<string, unknown>][] = [];
  const db = {
    from(table: string) {
      const filters = new Map<string, unknown>();
      filtersByTable.push([table, filters]);
      const query = {
        select: () => query, eq: (key: string, value: unknown) => { filters.set(key, value); return query; },
        order: () => query, limit: () => query,
        then: (resolve: (value: object) => void) => resolve({ data: table === 'employees' ? [alice] : [] }),
        maybeSingle: async () => ({ data: bob }),
      };
      return query;
    },
    rpc() { assert.fail('Rejected upload must not reach the transaction'); },
  } as unknown as SupabaseClient;
  const env = { PIXEL_SMART_UPLOAD_ENABLED: 'true', PIXEL_SMART_UPLOAD_GEMINI_KEY: 'unused-mocked-test',
    PIXEL_SMART_UPLOAD_SIGNING_KEY: 'synthetic-test-key-no-access-000000',
    R2_BUCKET: { put() { assert.fail('Rejected upload must not reach storage'); } } };
  const session = { tenantId: tenant, userId: 'synthetic-reviewer' } as AuthSession;
  const call = (path: string, body: FormData) => smartEmployeeRequest(new Request('https://localhost' + smartEmployeePath + path,
    { body, method: 'POST' }), env, db, session, false, true);
  const upload = new FormData();
  upload.append('file', bytes);
  const response = await call('/extract?vault=1', upload);
  assert.equal(response.status, 200);
  const reviewed = await response.json();
  assert.equal(reviewed.employee.id, alice.id);
  assert.ok(filtersByTable.every(([, filters]) => filters.get('tenant_id') === tenant));
  assert.equal(filtersByTable.find(([table]) => table === 'employees')?.[1].get('is_archived'), false);
  const saveBody = new FormData();
  saveBody.append('file', bytes);
  saveBody.append('review', JSON.stringify({ requestId: crypto.randomUUID(), documents: [{ ...reviewed, values: evidence }] }));
  assert.equal((await call('/save?employeeId=bob', saveBody)).status, 422);
  saveBody.set('review', JSON.stringify({ requestId: crypto.randomUUID(), confirmVaultMatch: true, documents: [{ ...reviewed, values: evidence }] }));
  assert.equal((await call('/save?vault=1&employeeId=bob', saveBody)).status, 422);
});

test('vault requires explicit approval and independent evidence, and later files recheck current identity', async () => {
  const { createHash, createHmac } = await import('node:crypto');
  const tenant = 'company_pixel_syntax';
  const userId = 'synthetic-vault-reviewer';
  const secret = 'synthetic-test-key-no-access-000000';
  const env = { PIXEL_SMART_UPLOAD_ENABLED: 'true', PIXEL_SMART_UPLOAD_GEMINI_KEY: 'synthetic-unused',
    PIXEL_SMART_UPLOAD_SIGNING_KEY: secret, R2_BUCKET: { put: async () => {
      if (interrupt) { interrupt = false; throw new Error('synthetic interrupted write'); }
      writes++;
    } } };
  const session = { tenantId: tenant, userId } as AuthSession;
  let current = { ...alice };
  let writes = 0;
  let interrupt = false;
  const saved = new Set<string>();
  const db = {
    from(table: string) {
      assert.equal(table, 'employees');
      const filters = new Map<string, unknown>();
      const query = { select: () => query, eq: (key: string, value: unknown) => { filters.set(key, value); return query; },
        maybeSingle: async () => ({ data: filters.get('id') === alice.id && filters.get('tenant_id') === tenant ? current : null }) };
      return query;
    },
    async rpc(_name: string, args: Record<string, any>) {
      if (args.p_preview) return { data: { ready: true } };
      if (!saved.has(args.p_request)) {
        saved.add(args.p_request);
        const passport = args.p_documents.find((doc: { kind: string }) => doc.kind === 'passport');
        if (passport) current = { ...current, passport_number: passport.number };
      }
      return { data: { employee: { id: alice.id } } };
    },
  } as unknown as SupabaseClient;
  async function signed(kind: string, fields: Record<string, string>, scope: string, options: { proof?: boolean; expired?: boolean } = {}) {
    const file = new File([`%PDF-1.7\n${kind} ${JSON.stringify(fields)}`], kind + '.pdf', { type: 'application/pdf' });
    const digest = createHash('sha256').update(Buffer.from(await file.arrayBuffer())).digest('hex');
    const extraction = { kind, side: 'unspecified', fields: Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, { value, confidence: 'high' }])) };
    const expires = Date.now() + (options.expired ? -60_000 : 60_000);
    const signature = createHmac('sha256', secret).update(JSON.stringify({ tenant, actor: userId, employeeId: scope, digest, extraction, expires })).digest('hex');
    return { file, review: { digest, signature, extraction, expires, values: fields, evidenceOnly: options.proof } };
  }
  const demographics = { fullName: alice.full_name, dateOfBirth: alice.date_of_birth };
  const proof = await signed('emirates_id', { ...demographics, emiratesId: evidence.emiratesId }, alice.id, { proof: true });
  const wrongProof = await signed('emirates_id', { ...demographics, emiratesId: '784199000000002' }, alice.id, { proof: true });
  const visa = await signed('visa', { ...demographics, number: 'VISA001' }, 'vault:');
  const licence = await signed('driving_license', { ...demographics, number: 'DL001' }, 'vault:');
  const wrongName = await signed('labour_card', { ...demographics, fullName: 'Synthetic Different Person', number: 'LC001' }, 'vault:');
  const passport = await signed('passport', { ...demographics, passportNumber: 'ZX0000009' }, 'vault:');
  const staleVisa = await signed('visa', { ...demographics, passportNumber: alice.passport_number, number: 'VISA002' }, 'vault:' + alice.id);
  const expired = await signed('visa', { ...demographics, number: 'VISA003' }, 'vault:', { expired: true });
  const call = (documents: (typeof visa)[], options: { action?: string; approve?: boolean; confirm?: boolean; employee?: string; requestId?: string } = {}) => {
    const action = options.action || 'save';
    const body = new FormData();
    if (action === 'save') documents.forEach(doc => body.append('file', doc.file));
    body.append('review', JSON.stringify({ requestId: options.requestId || crypto.randomUUID(), documents: documents.map(doc => doc.review),
      confirmVaultMatch: options.approve ?? true, confirmPassportChange: options.confirm ?? false }));
    const url = 'https://localhost' + smartEmployeePath + '/' + action + '?vault=1&employeeId=' + (options.employee || alice.id);
    return smartEmployeeRequest(new Request(url, { method: 'POST', body }), env, db, session, false, true);
  };
  assert.equal((await call([visa, proof], { approve: false })).status, 422);
  assert.equal((await call([visa], { action: 'review' })).status, 422);
  assert.equal((await call([visa, wrongProof])).status, 422);
  assert.equal((await call([wrongName, proof])).status, 422);
  assert.equal((await call([visa, proof], { employee: 'different-tenant-employee' })).status, 404);
  assert.equal((await call([passport])).status, 422);
  assert.equal((await call([passport, proof])).status, 422);
  assert.equal((await (await call([passport, proof], { action: 'review' })).json()).passportChange, true);
  assert.equal((await (await call([expired, proof])).json()).code, 'REVIEW_EXPIRED');
  assert.equal(writes, 0);
  const renewalRequest = crypto.randomUUID();
  interrupt = true;
  assert.equal((await call([passport, proof], { confirm: true, requestId: renewalRequest })).status, 503);
  assert.equal(saved.size, 0);
  assert.equal((await call([passport, proof], { confirm: true, requestId: renewalRequest })).status, 201);
  assert.equal((await call([passport, proof], { confirm: true, requestId: renewalRequest })).status, 201);
  assert.equal(saved.size, 1);
  assert.equal(current.passport_number, 'ZX0000009');
  assert.equal((await (await call([staleVisa])).json()).code, 'REVIEW_REQUIRED');
  // These reviews were issued before renewal and contain no stale passport reference.
  assert.equal((await call([visa, proof])).status, 201);
  assert.equal((await call([licence, proof])).status, 201);
  assert.equal(saved.size, 3);
});
