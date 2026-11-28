import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { receivePassportAuthoritative, returnPassportAuthoritative } from '../server/authoritativePassportCustody';

test('physical receipt and return preserve verified digital passport number and expiry', async () => {
  const fixture = mkdtempSync(join(tmpdir(), 'pixel-custody-test-'));
  const originalDirectory = process.cwd();
  process.chdir(fixture);
  try {
    const tenant = 'company_pixel_syntax';
    const employee = { id: 'synthetic-employee', employee_code: 'TEST001', full_name: 'Synthetic Employee',
      passport_number: 'ZX0000009', passport_expiry: '2032-01-01' };
    const updates: { table: string; payload: Record<string, unknown>; filters: Map<string, unknown> }[] = [];
    const db = {
      from(table: string) {
        const filters = new Map<string, unknown>();
        const query = {
          select: () => query, or: () => query,
          eq: (key: string, value: unknown) => { filters.set(key, value); return query; },
          limit: async () => ({ data: table === 'employees' ? [employee] : [], error: null }),
          maybeSingle: async () => ({ data: null, error: null }),
          update: (payload: Record<string, unknown>) => { updates.push({ table, payload, filters }); return query; },
          upsert: async () => ({ error: null }),
          insert: async () => ({ error: null }),
          then: (resolve: (result: object) => void) => resolve({ data: [], error: null }),
        };
        return query;
      },
    };
    const received = await receivePassportAuthoritative({ tenant_id: tenant, employee_id: employee.id,
      passport_number: 'ZX0000000', passport_expiry: '2030-01-01', user_name: 'Synthetic Reviewer' }, db);
    assert.equal(received.record.status, 'WITH_COMPANY');
    assert.equal(received.record.passport_number, 'ZX0000000');
    const returned = await returnPassportAuthoritative(received.record.id, {
      tenant_id: tenant, return_reason: 'Synthetic return', receiver_name: employee.full_name,
      receiver_acknowledged: true, user_name: 'Synthetic Reviewer',
    }, db);
    assert.equal(returned.record.status, 'WITH_RIDER');
    const masterUpdates = updates.filter(row => row.table === 'employees');
    assert.deepEqual(masterUpdates.map(row => row.payload.passport_status), ['With Company', 'With Rider']);
    assert.ok(masterUpdates.every(row => row.filters.get('tenant_id') === tenant &&
      !('passport_number' in row.payload) && !('passport_expiry' in row.payload)));
  } finally {
    process.chdir(originalDirectory);
    rmSync(fixture, { recursive: true, force: true });
  }
});
