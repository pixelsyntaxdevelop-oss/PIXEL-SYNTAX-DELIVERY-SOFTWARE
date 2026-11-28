import { strict as assert } from 'node:assert';
import { manualEmployeeIdentity } from '../server/manualEmployeeIdentity';
import { test } from 'node:test';
import { readSmartFile, validateExtraction } from '../server/smartEmployeeExtraction';
import { smartEmployeeRequest, smartEmployeePath, verifyDocumentIdentity } from '../server/smartEmployeeRoutes';
import { identityConflicts, normalizeField } from '../src/lib/smartEmployeeDocuments';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthSession } from '../worker';

const emiratesId = '784199000000001';
const passportNumber = 'ZX0000000';
const alice = { fullName: 'Synthetic Alice Example', emiratesId, dateOfBirth: '1990-01-01' };
const passport = { fullName: alice.fullName, passportNumber, dateOfBirth: alice.dateOfBirth };

test('validates calendar dates, Emirates ID and normalized identity numbers', () => {
  assert.equal(normalizeField('issueDate', '2025-02-29'), '');
  assert.equal(normalizeField('issueDate', '2024-02-29'), '2024-02-29');
  assert.equal(normalizeField('emiratesId', '784-1990-0000000-1'), emiratesId);
  assert.equal(normalizeField('passportNumber', 'zx 0000000'), passportNumber);
});

test('screens malformed data and leaves missing fields empty', () => {
  const result = validateExtraction({
    kind: 'passport',
    fields: {
      passportNumber: { value: passportNumber, confidence: 'high' },
      expiryDate: { value: '31/02/2025', confidence: 'high' },
      gender: { value: 'guessed', confidence: 'low' },
    },
  });
  assert.deepEqual(result.fields, { passportNumber: { value: passportNumber, confidence: 'high' } });
  assert.deepEqual(validateExtraction({ kind: 'unknown', fields: { passportNumber: { value: passportNumber, confidence: 'high' } } }).fields, {});
});

test('compares files in a batch and requires a stable identifier for renewal', () => {
  verifyDocumentIdentity([alice]);
  verifyDocumentIdentity([alice, passport]);
  verifyDocumentIdentity([alice, passport], alice);
  assert.deepEqual(identityConflicts([passport, { ...passport, passportNumber: 'ZX0000001' }]), ['passportNumber']);
  assert.throws(() => verifyDocumentIdentity([passport, { ...alice, fullName: 'Different Synthetic Person' }]), /conflicting full legal name/i);
  assert.throws(() => verifyDocumentIdentity([passport], alice), /matching Emirates ID or passport number/);
  assert.throws(() => verifyDocumentIdentity([alice, {}]), /could not be matched/);
  assert.throws(() => verifyDocumentIdentity([alice, { fullName: alice.fullName, passportNumber }]), /could not be matched/);
});

test('checks the signature and format of uploaded bytes', async () => {
  const pdf = new File(['%PDF-1.7\n'], 'unrelated-name.pdf', { type: 'application/pdf' });
  assert.equal((await readSmartFile(pdf)).bytes.toString(), '%PDF-1.7\n');
  await assert.rejects(readSmartFile(new File(['plaintext'], 'passport.pdf', { type: 'application/pdf' })), /contents do not match/);
});

test('checks role permissions and opt-in before any extraction', async () => {
  const session = { tenantId: 'company_pixel_syntax', userId: 'synthetic-user' } as AuthSession;
  const db = {} as SupabaseClient;
  const url = 'https://localhost' + smartEmployeePath;
  const post = new Request(url + '/extract', { method: 'POST' });
  assert.equal((await smartEmployeeRequest(post, {}, db, session, false, false)).status, 403);
  assert.equal((await smartEmployeeRequest(post, {}, db, session, true, false)).status, 503);
  assert.deepEqual(await (await smartEmployeeRequest(new Request(url), {}, db, session, true, false)).json(), { enabled: false });
});

test('rejects disconnected groups even when every file has an apparent match', () => {
  assert.throws(() => verifyDocumentIdentity([
    { emiratesId }, { emiratesId }, { passportNumber }, { passportNumber },
  ]), /could not be matched/);
});

test('Worker requires a persisted session and rechecks tenant and profile permissions', async () => {
  const { default: worker } = await import('../worker');
  const now = new Date();
  const stored = {
    tenant_id: 'company_pixel_syntax', user_id: 'synthetic-user', role: 'ERP_USER',
    created_at: now.toISOString(), expires_at: new Date(+now + 60_000).toISOString(),
  };
  let persisted: typeof stored | null = null;
  let profile: Record<string, unknown> | null = { role: 'ERP_USER', status: 'ACTIVE', allowed_modules: ['ALL'] };
  const database = {
    from(table: string) {
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => ({ data: table === 'user_sessions' ? persisted : profile, error: null }),
      };
      return query;
    },
  };
  const url = 'https://localhost' + smartEmployeePath;
  const call = (headers?: HeadersInit) => worker.fetch(new Request(url, { headers }), { mockSupabase: database }, {});
  assert.equal((await call()).status, 401);
  const headers = { Authorization: 'Bearer synthetic-token' };
  assert.equal((await call(headers)).status, 401);
  persisted = { ...stored, tenant_id: 'different_tenant' };
  assert.equal((await call(headers)).status, 403);
  persisted = stored;
  assert.equal((await call({ ...headers, 'x-tenant-id': 'different_tenant' })).status, 403);
  profile = { role: 'ACCOUNTANT', status: 'ACTIVE', allowed_modules: ['ALL'] };
  assert.equal((await call(headers)).status, 403);
  profile = { role: 'ERP_USER', status: 'ACTIVE', allowed_modules: ['payroll'] };
  assert.equal((await call(headers)).status, 403);
  profile = { role: 'OPERATIONS_MANAGER', status: 'ACTIVE', allowed_modules: ['employees_list'] };
  const permitted = await call(headers);
  assert.equal(permitted.status, 200);
  assert.deepEqual(await permitted.json(), { enabled: false });
});

test('a changed passport number needs an independently matching Emirates ID', () => {
  const existing = { ...alice, passportNumber };
  const proposed = { ...passport, passportNumber: 'ZX0000001' };
  assert.throws(() => verifyDocumentIdentity([proposed], existing, true), /requires a passport and an Emirates ID/);
  assert.doesNotThrow(() => verifyDocumentIdentity([alice, proposed], existing, true));
  assert.throws(() => verifyDocumentIdentity([alice, proposed, passport], existing, true), /conflicting passport number/i);
});

test('new employee review and save enforce signed identity before side effects', async t => {
  const { createHash, createHmac } = await import('node:crypto');
  const session = { tenantId: 'company_pixel_syntax', userId: 'synthetic-user' } as AuthSession;
  const key = 'local-test-key-with-no-production-access';
  const expires = Date.now() + 60_000;
  const identityScan = new File(['%PDF-1.7\nsynthetic identity'], 'identity.pdf', { type: 'application/pdf' });
  const passportScan = new File(['%PDF-1.7\nsynthetic passport'], 'travel.pdf', { type: 'application/pdf' });
  const files = [identityScan, passportScan];
  const signedDocument = async (file: File, kind: string, values: Record<string, string>, confidence = 'high') => {
    const extraction = {
      kind,
      side: 'unspecified',
      fields: Object.fromEntries(Object.entries(values).map(([field, value]) => [field, { value, confidence }])),
    };
    const bytes = Buffer.from(await file.arrayBuffer());
    const digest = createHash('sha256').update(bytes).digest('hex');
    const signature = createHmac('sha256', key).update(JSON.stringify({
      tenant: session.tenantId, actor: session.userId, employeeId: '', digest, extraction, expires,
    })).digest('hex');
    return { values, extraction, signature, digest, expires };
  };
  const documents = [
    await signedDocument(identityScan, 'emirates_id', alice),
    await signedDocument(passportScan, 'passport', passport),
  ];
  const requestId = '11111111-1111-4111-8111-111111111111';
  const keys: string[] = [];
  let failSecond = true;
  let commits = 0;
  const env = {
    PIXEL_SMART_UPLOAD_ENABLED: 'true',
    PIXEL_SMART_UPLOAD_GEMINI_KEY: 'unused-synthetic-test-value',
    PIXEL_SMART_UPLOAD_SIGNING_KEY: key,
    R2_BUCKET: {
      async put(path: string) {
        keys.push(path);
        if (failSecond && keys.length === 2) throw new Error('Synthetic write interruption');
      },
    },
  };
  const db = {
    async rpc(name: string, args: Record<string, unknown>) {
      assert.equal(name, 'pixel_smart_employee_documents');
      assert.equal(args.p_request, requestId);
      assert.equal(args.p_tenant, session.tenantId);
      const evidence = args.p_identity as Record<string, unknown>;
      assert.equal(evidence.fullName, alice.fullName);
      assert.equal(evidence.dateOfBirth, alice.dateOfBirth);
      assert.equal(evidence.emiratesId, emiratesId);
      assert.equal(evidence.passportNumber, passportNumber);
      const metadata = args.p_documents as { number: string; expiry_date: string }[];
      assert.deepEqual(metadata.map(doc => doc.number), [emiratesId, passportNumber]);
      if (!args.p_preview) assert.equal(metadata[1].expiry_date, '2031-01-01');
      commits++;
      return { data: { employee: { id: 'synthetic-created-employee' } }, error: null };
    },
  } as unknown as SupabaseClient;
  const call = (inputs: File[] = files, proposed = documents, fullName = alice.fullName, action = 'save') => {
    const body = new FormData();
    body.append('review', JSON.stringify({
      requestId, documents: proposed,
      details: { fullName, branchId: 'main', state: 'Dubai', designation: 'Driver', contractorType: 'Own' },
    }));
    if (action === 'save') inputs.forEach(file => body.append('file', file));
    const request = new Request('https://localhost' + smartEmployeePath + '/' + action, { body, method: 'POST' });
    return smartEmployeeRequest(request, env, db, session, true, true);
  };
  for (const [index, field, value] of [
    [0, 'emiratesId', '784199000000002'], [1, 'passportNumber', 'ZX0000009'],
    [0, 'fullName', 'Synthetic Different Person'], [0, 'dateOfBirth', '1991-01-01'],
    [0, 'passportNumber', 'ZX0000000'],
  ] as const) {
    await t.test(`rejects replacement or unsigned addition of ${field} on the original file`, async () => {
      const proposed = documents.map((doc, i) => i === index ? { ...doc, values: { ...doc.values, [field]: value } } : doc);
      for (const action of ['review', 'save']) assert.equal((await call(files, proposed, alice.fullName, action)).status, 422);
      assert.equal(keys.length, 0);
      assert.equal(commits, 0);
    });
  }
  await t.test('rejects a different master name and conflicting signed originals', async () => {
    assert.equal((await call(files, documents, 'Synthetic Different Person')).status, 422);
    const conflicting = await signedDocument(passportScan, 'passport', { ...passport, fullName: 'Synthetic Different Person' });
    assert.equal((await call(files, [documents[0], conflicting])).status, 422);
    const lowConfidence = await signedDocument(passportScan, 'passport', { ...passport, dateOfBirth: '1991-01-01' }, 'low');
    assert.equal((await call(files, [documents[0], { ...lowConfidence, values: {} }])).status, 422);
    assert.equal(keys.length, 0);
    assert.equal(commits, 0);
  });
  await t.test('accepts non-identity corrections and preserves canonical evidence through a storage retry', async () => {
    const proposed = [
      { ...documents[0], values: { ...alice, emiratesId: '784-1990-0000000-1', dateOfBirth: '' } },
      { ...documents[1], values: { ...passport, expiryDate: '2031-01-01' } },
    ];
    assert.equal((await call([...files].reverse(), proposed)).status, 422);
    assert.equal(keys.length, 0);
    assert.equal((await call(files, proposed)).status, 503);
    assert.equal(commits, 0);
    failSecond = false;
    assert.equal((await call(files, proposed, 'synthetic alice example')).status, 201);
    assert.equal(commits, 1);
    assert.deepEqual(keys.slice(0, 2), keys.slice(2));
    assert.ok(keys.every(path => path.startsWith('documents/company_pixel_syntax/employees/smart/')));
  });
});

test('manual employee data keeps unknown identity and joining date empty', () => {
  const missing = manualEmployeeIdentity({ full_name: 'Synthetic Example', joining_date: '' });
  assert.ok(Object.values(missing).every(value => value === null));
  const supplied = manualEmployeeIdentity({ joiningDate: '2026-11-20', passportNo: 'ZZ0000000', passportExpiry: '2030-01-01', gender: 'Other' });
  assert.equal(supplied.joining_date, '2026-11-20');
  assert.equal(supplied.passport_number, 'ZZ0000000');
  assert.equal(supplied.passport_expiry, '2030-01-01');
  assert.equal(supplied.gender, 'Other');
  assert.throws(() => manualEmployeeIdentity({ joining_date: '2026-02-30' }), /Joining date/);
});

test('asset-only preview refuses API access before touching supplied bindings', async () => {
  const { default: worker } = await import('../worker');
  const env = { PIXEL_ASSET_ONLY_PREVIEW: 'true', mockSupabase: { from() { throw new Error('Database must be unreachable'); } } };
  assert.equal((await worker.fetch(new Request('https://preview.example/api/health'), env, {})).status, 200);
  assert.equal((await worker.fetch(new Request('https://preview.example/api/erp/master-employees'), env, {})).status, 503);
  assert.equal((await worker.fetch(new Request('https://preview.example/login', { method: 'POST' }), env, {})).status, 503);
});

test('private read uses a persisted session, current role, tenant-scoped version and private R2', async () => {
  const { default: worker } = await import('../worker');
  const now = new Date();
  let stored: Record<string, unknown> | null = {
    tenant_id: 'company_pixel_syntax', user_id: 'synthetic-user', role: 'ERP_USER',
    created_at: now.toISOString(), expires_at: new Date(+now + 60_000).toISOString(),
  };
  let allowed = ['payroll'];
  const paths: string[] = [];
  const storagePath = 'documents/company_pixel_syntax/employees/smart/synthetic/test';
  const database = {
    from(table: string) {
      const filters = new Map<string, unknown>();
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => { filters.set(column, value); return query; },
        maybeSingle: async () => {
          if (table === 'user_sessions') return { data: stored };
          assert.equal(filters.get('tenant_id'), 'company_pixel_syntax');
          if (table === 'profiles') return { data: { role: 'ERP_USER', status: 'ACTIVE', allowed_modules: allowed } };
          if (table === 'entity_documents') {
            assert.equal(filters.get('is_archived'), false);
            return { data: filters.get('id') === 'doc_test' ? { id: 'doc_test' } : null };
          }
          assert.equal(table, 'document_versions');
          assert.equal(filters.get('document_id'), 'doc_test');
          return { data: filters.get('id') === 'ver_test' ? { storage_path: storagePath, file_name: 'test.pdf', mime_type: 'application/pdf' } : null };
        },
      };
      return query;
    },
  };
  const env = { mockSupabase: database, R2_BUCKET: { async get(path: string) {
    paths.push(path);
    return { arrayBuffer: async () => new TextEncoder().encode('synthetic content').buffer };
  } } };
  const call = (path = 'doc_test?versionId=ver_test', tenant = 'company_pixel_syntax') =>
    worker.fetch(new Request('https://localhost/api/erp/storage/read-url/' + path, {
      headers: { Authorization: 'Bearer synthetic-token', 'x-tenant-id': tenant },
    }), env, {});
  assert.equal((await call()).status, 403);
  allowed = ['employees_list'];
  assert.equal((await call(undefined, 'other_tenant')).status, 403);
  assert.equal((await call('doc_foreign?versionId=ver_test')).status, 404);
  assert.equal((await call('doc_test?versionId=ver_foreign')).status, 404);
  assert.deepEqual(paths, []);
  const result = await call();
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(paths, [storagePath]);
  assert.match((await result.json()).readUrl, /^data:application\/pdf;base64,/);
  stored = null;
  assert.equal((await call()).status, 401);
});

test('Worker manual creation preserves explicit values without fabricating absent dates', async () => {
  const { default: worker } = await import('../worker');
  const now = new Date();
  const session = {
    tenant_id: 'company_pixel_syntax', user_id: 'synthetic-operator', role: 'ERP_USER',
    created_at: now.toISOString(), expires_at: new Date(+now + 60_000).toISOString(),
  };
  const rows: Record<string, unknown>[] = [];
  const db = {
    from(table: string) {
      const query = {
        select: () => query, eq: () => query, update: () => query,
        insert: (row: Record<string, unknown>) => { assert.equal(table, 'employees'); rows.push(row); return query; },
        maybeSingle: async () => ({ data: table === 'user_sessions' ? session : { id: 'fixture-master' } }),
        single: async () => ({ data: rows.at(-1) }),
        then: (callback: (result: object) => void) => Promise.resolve({ error: null }).then(callback),
      };
      return query;
    },
  };
  const call = (payload: object) => worker.fetch(new Request('https://localhost/api/erp/master-employees', {
    method: 'POST',
    headers: { Authorization: 'Bearer synthetic-manual-route-token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ full_name: 'Synthetic Manual Employee', employee_code: 'ALL9911', ...payload }),
  }), { mockSupabase: db }, {});
  const missing = await call({});
  assert.equal(missing.status, 201);
  assert.equal(rows[0].joining_date, null);
  assert.equal(rows[0].date_of_birth, null);
  assert.equal(rows[0].passport_expiry, null);
  assert.equal(rows[0].nationality, null);
  assert.equal(rows[0].gender, null);
  assert.equal(rows[0].full_name, 'Synthetic Manual Employee');
  assert.equal((await call({ joining_date: '2026-02-30' })).status, 400);
  const supplied = await call({ joining_date: '2026-11-20', passport_expiry: '2030-01-01' });
  assert.equal(supplied.status, 201);
  assert.equal(rows[1].joining_date, '2026-11-20');
  assert.equal(rows[1].passport_expiry, '2030-01-01');
});
