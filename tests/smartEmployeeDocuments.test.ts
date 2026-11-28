import { strict as assert } from 'node:assert';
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

test('storage failure leaves the transaction untouched and retry uses the same private keys', async () => {
  const { createHash, createHmac } = await import('node:crypto');
  const session = { tenantId: 'company_pixel_syntax', userId: 'synthetic-user' } as AuthSession;
  const key = 'local-test-key-with-no-production-access';
  const expires = Date.now() + 60_000;
  const identityScan = new File(['%PDF-1.7\nsynthetic identity'], 'identity.pdf', { type: 'application/pdf' });
  const passportScan = new File(['%PDF-1.7\nsynthetic passport'], 'travel.pdf', { type: 'application/pdf' });
  const files = [identityScan, passportScan];
  const documents = await Promise.all(files.map(async (file, i) => {
    const values = i === 0 ? alice : passport;
    const extraction = {
      kind: i === 0 ? 'emirates_id' : 'passport',
      side: 'unspecified',
      fields: Object.fromEntries(Object.entries(values).map(([field, value]) => [field, { value, confidence: 'high' }])),
    };
    const bytes = Buffer.from(await file.arrayBuffer());
    const digest = createHash('sha256').update(bytes).digest('hex');
    const signature = createHmac('sha256', key).update(JSON.stringify({
      tenant: session.tenantId, actor: session.userId, employeeId: '', digest, extraction, expires,
    })).digest('hex');
    return { values, extraction, signature, digest, expires };
  }));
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
      commits++;
      return { data: { employee: { id: 'synthetic-created-employee' } }, error: null };
    },
  } as unknown as SupabaseClient;
  const call = (inputs: File[]) => {
    const body = new FormData();
    body.append('review', JSON.stringify({
      requestId, documents,
      details: { fullName: alice.fullName, branchId: 'main', state: 'Dubai', designation: 'Driver', contractorType: 'Own' },
    }));
    inputs.forEach(file => body.append('file', file));
    const request = new Request('https://localhost' + smartEmployeePath + '/save', { body, method: 'POST' });
    return smartEmployeeRequest(request, env, db, session, true, true);
  };
  assert.equal((await call([...files].reverse())).status, 422);
  assert.equal(keys.length, 0);
  assert.equal((await call(files)).status, 503);
  assert.equal(commits, 0);
  failSecond = false;
  assert.equal((await call(files)).status, 201);
  assert.equal(commits, 1);
  assert.deepEqual(keys.slice(0, 2), keys.slice(2));
  assert.ok(keys.every(path => path.startsWith('documents/company_pixel_syntax/employees/smart/')));
});
