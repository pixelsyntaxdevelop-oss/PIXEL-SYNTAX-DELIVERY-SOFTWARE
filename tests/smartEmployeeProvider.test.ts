import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { extractEmployeeDocument } from '../server/smartEmployeeExtraction';
import { verifyDocumentIdentity } from '../server/smartEmployeeRoutes';
import { reviewedExtractionValues } from '../src/lib/smartEmployeeDocuments';

const key = process.env.PIXEL_SYNTHETIC_GEMINI_TEST_KEY;
const fixtures = process.env.PIXEL_SYNTHETIC_FIXTURE_DIR;
const allowed = process.env.PIXEL_RUN_SYNTHETIC_GEMINI_TESTS === 'true' && Boolean(key && fixtures);
const options = { skip: allowed ? false : 'BLOCKED: approved synthetic Gemini key and fixture directory are required' };
const model = process.env.PIXEL_SMART_UPLOAD_GEMINI_MODEL || 'gemini-3.5-flash-lite';

async function extract(name: string, mime = 'image/png') {
  return extractEmployeeDocument(await readFile(join(fixtures!, name)), mime, key!, model);
}

test('Gemini reads single Emirates ID and passport and matches the mixed batch', options, async () => {
  const id = await extract('emirates-id.png');
  const passport = await extract('passport.png');
  assert.equal(id.kind, 'emirates_id');
  assert.equal(id.fields.emiratesId?.value, '784199000000001');
  assert.equal(passport.kind, 'passport');
  assert.equal(passport.fields.passportNumber?.value, 'ZX0000000');
  verifyDocumentIdentity([reviewedExtractionValues(id), reviewedExtractionValues(passport)]);
  const conflict = await extract('conflict-passport.png');
  assert.throws(() => verifyDocumentIdentity([reviewedExtractionValues(id), reviewedExtractionValues(conflict)]), /conflicting/);
});

test('Gemini reads both pages of an image-only PDF', options, async () => {
  const result = await extract('scanned-multipage.pdf', 'application/pdf');
  assert.equal(result.kind, 'emirates_id');
  assert.equal(result.fields.emiratesId?.value, '784199000000001');
  assert.equal(result.fields.dateOfBirth?.value, '1990-01-01');
  assert.equal(result.fields.expiryDate?.value, '2030-01-01');
});

test('Gemini rejects a blank synthetic image', options, async () => {
  const result = await extract('unreadable.png');
  assert.equal(result.kind, 'unknown');
  assert.deepEqual(result.fields, {});
});
