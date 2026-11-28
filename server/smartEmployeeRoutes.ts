import crypto from 'node:crypto';
import { tenantRows } from './tenantPagination';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthSession } from '../worker';
import {
  documentFields, employeeStates, extractedValues, identityConflicts, identityFields, identityMatchValue, reviewedExtractionValues,
  maxDocumentBytes, maxDocuments, normalizeField, type Extraction, type Field, type Values,
} from '../src/lib/smartEmployeeDocuments';
import { extractEmployeeDocument, readSmartFile } from './smartEmployeeExtraction';

export const smartEmployeePath = '/api/erp/smart-employee-documents';
const reviewLifetime = 2 * 60 * 60 * 1000;
const hash = (bytes: crypto.BinaryLike) => crypto.createHash('sha256').update(bytes).digest('hex');
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

function sign(review: object, secret: string) {
  return crypto.createHmac('sha256', secret).update(JSON.stringify(review)).digest('hex');
}

function signedReview(session: AuthSession, employeeId: string, digest: string, extraction: Extraction, expires: number) {
  return { tenant: session.tenantId, actor: session.userId, employeeId, digest, extraction, expires };
}

function validateValues(raw: unknown): Values {
  const result: Values = {};
  for (const field of Object.keys(documentFields) as Field[]) {
    const entry = (raw as Values | null)?.[field];
    if (!entry) continue;
    const value = normalizeField(field, entry);
    if (!value) throw new Error(`Invalid ${documentFields[field].toLowerCase()}.`);
    result[field] = value;
  }
  if (result.issueDate && result.expiryDate && result.issueDate > result.expiryDate) {
    throw new Error('Issue date must precede expiry date.');
  }
  return result;
}

export function verifyDocumentIdentity(originals: Values[], employee?: Values, allowPassportRenewal = false) {
  const currentPassport = employee?.passportNumber;
  const renewedPassport = originals.find(doc => doc.passportNumber)?.passportNumber;
  const passportChanged = Boolean(employee && renewedPassport && (currentPassport || allowPassportRenewal) &&
    identityMatchValue('passportNumber', currentPassport || '') !== identityMatchValue('passportNumber', renewedPassport));
  const matchedEmiratesId = employee?.emiratesId && originals.some(doc => doc.emiratesId &&
    identityMatchValue('emiratesId', doc.emiratesId) === identityMatchValue('emiratesId', employee.emiratesId));
  if (passportChanged && allowPassportRenewal && matchedEmiratesId) {
    employee = { ...employee, passportNumber: undefined };
  } else if (passportChanged) {
    throw new Error('A new passport number requires a passport and an Emirates ID matching the selected employee.');
  }
  const conflicts = identityConflicts(employee ? [...originals, employee] : originals);
  if (conflicts.length) throw new Error(`Conflicting ${conflicts.map(field => documentFields[field].toLowerCase()).join(', ')}. Review the original files.`);
  if (employee) {
    const matchingIdentifier = originals.some(doc => (['emiratesId', 'passportNumber'] as const).some(field =>
      employee[field] && doc[field] && identityMatchValue(field, employee[field]) === identityMatchValue(field, doc[field])));
    if (!matchingIdentifier) throw new Error('A matching Emirates ID or passport number is required to verify this employee.');
  }
  // Require a connected set of evidence, rooted at the selected employee
  // for renewals. Two internally consistent but unrelated groups cannot mix.
  const participants = employee ? [employee, ...originals] : originals;
  const root = participants[0];
  if (!root || (!root.fullName && !root.emiratesId && !root.passportNumber)) {
    throw new Error('The document has no readable identity evidence.');
  }
  const links = (left: Values, right: Values) =>
    (['emiratesId', 'passportNumber'] as const).some(field => left[field] && right[field] &&
      identityMatchValue(field, left[field]) === identityMatchValue(field, right[field])) ||
    (left.fullName && right.fullName && identityMatchValue('fullName', left.fullName) === identityMatchValue('fullName', right.fullName) &&
      (left.dateOfBirth && left.dateOfBirth === right.dateOfBirth));
  const joined = new Set([0]);
  for (const current of joined) {
    participants.forEach((candidate, index) => {
      if (!joined.has(index) && links(participants[current], candidate)) joined.add(index);
    });
  }
  const missing = participants.findIndex((_, index) => !joined.has(index));
  if (missing !== -1) {
    throw new Error(`File ${employee ? missing : missing + 1} could not be matched to this employee. Include a readable document with matching identity details.`);
  }
}

export function verifiedVaultEmployee(evidence: Values, employees: { id: string; full_name: string; employee_code: string;
  emirates_id_number?: string; passport_number?: string; date_of_birth?: string }[]) {
  const matches = employees.filter(employee =>
    (evidence.emiratesId && identityMatchValue('emiratesId', employee.emirates_id_number || '') ===
      identityMatchValue('emiratesId', evidence.emiratesId)) ||
    (evidence.passportNumber && identityMatchValue('passportNumber', employee.passport_number || '') ===
      identityMatchValue('passportNumber', evidence.passportNumber)));
  const unique = [...new Map(matches.map(employee => [employee.id, employee])).values()];
  if (unique.length !== 1) throw new Error(unique.length ? 'More than one employee matches. Review this file manually.' :
    'No employee matches a verified Emirates ID or passport number.');
  const employee = unique[0];
  verifyDocumentIdentity([evidence], {
    fullName: employee.full_name, emiratesId: employee.emirates_id_number,
    passportNumber: employee.passport_number, dateOfBirth: employee.date_of_birth,
  });
  return { id: employee.id, name: employee.full_name, code: employee.employee_code };
}

async function matchVaultDocument(db: SupabaseClient, tenant: string, extraction: Extraction) {
  const evidence = reviewedExtractionValues(extraction);
  if (!evidence.emiratesId && !evidence.passportNumber) {
    throw new Error('A readable Emirates ID or passport number is required to match an employee.');
  }
  if ((extraction.kind === 'emirates_id' && !evidence.emiratesId) ||
      (extraction.kind === 'passport' && !evidence.passportNumber)) {
    throw new Error('The primary document number is unreadable. Upload a clearer original.');
  }
  validateValues(evidence);
  let employees;
  try {
    employees = await tenantRows(db, 'employees', tenant,
      'id,full_name,employee_code,emirates_id_number,passport_number,date_of_birth', q => q.eq('is_archived', false));
  } catch {
    return { unavailable: true } as const;
  }
  return { employee: verifiedVaultEmployee(evidence, employees) } as const;
}

const vaultScope = (employeeId = '') => `vault:${employeeId}`;
const vaultManualKinds = ['visa', 'driving_license', 'labour_card', 'passport'];

function hasMatchingEmiratesIdProof(documents: Review[], employee: Values) {
  return documents.some(doc => doc.evidenceOnly && doc.extraction.kind === 'emirates_id' &&
    Boolean(employee.emiratesId) && identityMatchValue('emiratesId', reviewedExtractionValues(doc.extraction).emiratesId || '') ===
    identityMatchValue('emiratesId', employee.emiratesId || ''));
}

type Review = { extraction: Extraction; signature: string; expires: number; values: Values; evidenceOnly?: boolean };

async function getOptions(db: SupabaseClient, tenant: string) {
  const [branches, contractors] = await Promise.all([
    db.from('branches').select('id,name').eq('tenant_id', tenant).eq('is_active', true).order('name'),
    db.from('visa_contractor_types').select('name,requires_vendor_company').eq('tenant_id', tenant).eq('is_active', true).order('name'),
  ]);
  if (branches.error || contractors.error) throw new Error('Employee reference data is unavailable.');
  return { branches: branches.data, contractors: contractors.data.length ? contractors.data : [
    { name: 'Own', requires_vendor_company: false }, { name: 'Contractor', requires_vendor_company: true },
  ] };
}

export async function smartEmployeeRequest(request: Request, env: any, db: SupabaseClient, session: AuthSession, canCreate: boolean, canEdit: boolean) {
  const url = new URL(request.url);
  const employeeId = url.searchParams.get('employeeId') || '';
  const pathname = url.pathname.replace(/\/+$/, '');
  const vault = url.searchParams.get('vault') === '1';
  if (employeeId || vault ? !canEdit : !canCreate) return reply({ error: 'Employee and document permissions are required.' }, 403);
  const apiKey = env.PIXEL_SMART_UPLOAD_GEMINI_KEY;
  const secret = env.PIXEL_SMART_UPLOAD_SIGNING_KEY;
  const model = env.PIXEL_SMART_UPLOAD_GEMINI_MODEL || 'gemini-3.5-flash-lite';
  const enabled = env.PIXEL_SMART_UPLOAD_ENABLED === 'true' && apiKey && typeof secret === 'string' &&
    secret.length >= 32 && /^gemini-[a-z0-9.-]+$/.test(model);
  if (pathname === smartEmployeePath && request.method === 'GET') {
    if (!enabled) return reply({ enabled: false });
    try {
      return reply({ enabled: true, ...(employeeId || vault ? {} : await getOptions(db, session.tenantId)) });
    } catch {
      return reply({ error: 'Employee reference data is unavailable.' }, 503);
    }
  }
  if (request.method !== 'POST') return reply({ error: 'Method not allowed.' }, 405);
  if (!enabled) return reply({ error: 'Smart Upload is awaiting administrator configuration.' }, 503);
  const action = pathname.slice(smartEmployeePath.length + 1);
  if (!['extract', 'review', 'save'].includes(action)) return reply({ error: 'Unknown operation.' }, 404);
  if (vault && (action === 'extract' ? Boolean(employeeId) : !employeeId)) return reply({ error: 'Invalid vault operation.' }, 400);
  if (employeeId && !/^[A-Za-z0-9_-]{1,64}$/.test(employeeId)) return reply({ error: 'Employee not found.' }, 404);
  const tenant = session.tenantId;
  let employeeIdentity: Values | undefined;
  if (employeeId) {
    const { data, error } = await db.from('employees').select('full_name,emirates_id_number,passport_number,date_of_birth')
      .eq('tenant_id', tenant).eq('id', employeeId).eq('is_archived', false).maybeSingle();
    if (error) return reply({ error: 'Employee verification unavailable.' }, 503);
    if (!data) return reply({ error: 'Employee not found.' }, 404);
    employeeIdentity = {
      fullName: data.full_name, emiratesId: data.emirates_id_number || undefined,
      passportNumber: data.passport_number || undefined, dateOfBirth: data.date_of_birth || undefined,
    };
  }
  const sizeLimit = (action === 'extract' ? 1 : action === 'save' ? 2 : 0) * maxDocumentBytes + 128 * 1024;
  if (!request.headers.get('content-type')?.startsWith('multipart/form-data;')) {
    return reply({ error: 'Expected a multipart file upload.' }, 415);
  }
  if (Number(request.headers.get('content-length')) > sizeLimit) return reply({ error: 'Upload exceeds the size limit.' }, 413);
  // Limit the streamed body before invoking the multipart parser.
  const reader = request.body?.getReader();
  if (!reader) return reply({ error: 'Missing upload.' }, 400);
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > sizeLimit) {
        await reader.cancel();
        return reply({ error: 'Upload exceeds the size limit.' }, 413);
      }
      chunks.push(new Uint8Array(value));
    }
  } catch {
    return reply({ error: 'Upload interrupted. Please retry.', code: 'UPLOAD_INTERRUPTED' }, 400);
  }
  let form: FormData;
  try {
    form = await new Response(new Blob(chunks), { headers: { 'Content-Type': request.headers.get('content-type') || '' } }).formData();
  } catch {
    return reply({ error: 'Invalid upload.' }, 400);
  }
  chunks.length = 0;
  if (action === 'extract') {
    let input: Awaited<ReturnType<typeof readSmartFile>>;
    try { input = await readSmartFile(form.get('file')); }
    catch (error) { return reply({ error: (error as Error).message }, 400); }
    const digest = hash(input.bytes);
    if (vault) {
      const { data, error } = await db.from('document_files').select('id')
        .eq('tenant_id', tenant).eq('checksum', digest).limit(1);
      if (error) return reply({ error: 'Duplicate verification is unavailable.' }, 503);
      if (data?.length) return reply({ error: 'This original is already registered in the vault.' }, 409);
    }
    let extraction: Extraction;
    try {
      extraction = await extractEmployeeDocument(input.bytes, input.file.type, apiKey, model);
    } catch {
      return reply({ error: 'Document extraction is unavailable. Retry in a moment.' }, 502);
    }
    if (extraction.kind === 'unknown' || !Object.keys(extraction.fields).length) {
      return reply({ error: 'The document could not be read or recognized. Try a clearer scan.' }, 422);
    }
    const expires = Date.now() + reviewLifetime;
    if (vault) {
      try {
        if (url.searchParams.get('manual') === '1') throw new Error('Select the employee and add a separate Emirates ID scan.');
        const match = await matchVaultDocument(db, tenant, extraction);
        if ('unavailable' in match) return reply({ error: 'Employee or duplicate verification is unavailable.' }, 503);
        const signature = sign(signedReview(session, vaultScope(match.employee.id), digest, extraction, expires), secret);
        return reply({ signature, digest, expires, extraction, employee: match.employee });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Document verification failed.';
        const evidence = reviewedExtractionValues(extraction);
        if (vaultManualKinds.includes(extraction.kind) && !(
          extraction.kind === 'passport' && !evidence.passportNumber
        )) {
          const signature = sign(signedReview(session, vaultScope(), digest, extraction, expires), secret);
          return reply({ signature, digest, expires, extraction, needsEvidence: true, message });
        }
        return reply({ error: message }, 422);
      }
    }
    const signature = sign(signedReview(session, employeeId, digest, extraction, expires), secret);
    return reply({ signature, digest, expires, extraction });
  }
  let requestId: string;
  let details: Record<string, string>;
  let evidenceIdentity: Values;
  let passportChange = false;
  let vaultManual = false;
  let documents: (Review & { digest: string; file?: File; bytes?: Buffer })[];
  try {
    const raw = JSON.parse(text(form.get('review')));
    requestId = text(raw.requestId);
    if (!/^[0-9a-f-]{36}$/.test(requestId)) throw new Error('Invalid upload reference.');
    if (!Array.isArray(raw.documents) || raw.documents.length < 1 || raw.documents.length > maxDocuments) throw new Error('Select up to six documents.');
    if (vault && (raw.documents.length > 2 || raw.documents.filter((doc: Review) => doc.evidenceOnly !== true).length !== 1)) {
      throw new Error('Review one vault document and at most one supporting Emirates ID at a time.');
    }
    if (vault && action === 'save' && raw.confirmVaultMatch !== true) {
      throw new Error('Confirm this employee and document match before saving.');
    }
    const files = form.getAll('file');
    if (action === 'save' && files.length !== raw.documents.length) throw new Error('Select all original files again.');
    if (action === 'save' && files.reduce((total, file) => total + (file instanceof File ? file.size : 0), 0) > 20 * 1024 * 1024) {
      throw new Error('The combined upload must be under 20 MB.');
    }
    documents = [];
    for (const [index, review] of raw.documents.entries()) {
      const input = action === 'save' ? await readSmartFile(files[index]) : undefined;
      const digest = input ? hash(input.bytes) : text(review.digest);
      const isSupporting = Boolean(employeeId && review.evidenceOnly === true);
      const scope = vault && !isSupporting ? vaultScope(employeeId) : employeeId;
      const matches = (scopeId: string) => {
        const expected = sign(signedReview(session, scopeId, digest, review.extraction, review.expires), secret);
        return /^[a-f0-9]{64}$/.test(text(review.signature)) &&
          crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(review.signature, 'hex'));
      };
      if (!Number.isFinite(review.expires) || review.expires < Date.now()) {
        return reply({ error: 'Document review expired. Read the original again and reconfirm the match.', code: 'REVIEW_EXPIRED' }, 422);
      }
      if (!matches(scope)) {
        if (!vault || isSupporting || !vaultManualKinds.includes(review.extraction?.kind) || !matches(vaultScope())) {
          throw new Error('Document review expired or changed. Run extraction again.');
        }
        vaultManual = true;
      }
      const values = validateValues(review.values);
      const verified = reviewedExtractionValues(review.extraction);
      for (const field of identityFields) {
        const submitted = values[field];
        const original = verified[field];
        if (submitted && (!original || identityMatchValue(field, submitted) !== identityMatchValue(field, original))) {
          throw new Error(`${documentFields[field]} conflicts with verified document evidence. Upload a clearer scan and run extraction again.`);
        }
        // Blanks or harmless formatting changes cannot remove or alter signed evidence.
        if (original) values[field] = original;
        else delete values[field];
      }
      documents.push({ ...input, digest, evidenceOnly: Boolean(employeeId && review.evidenceOnly === true), extraction: review.extraction, signature: review.signature, expires: review.expires, values });
    }
    if (new Set(documents.map(doc => doc.digest)).size !== documents.length) throw new Error('Remove duplicate files.');
    const conflictingEvidence = identityConflicts(documents.map(doc => extractedValues(doc.extraction)));
    if (conflictingEvidence.length) {
      throw new Error(`Conflicting ${conflictingEvidence.map(field => documentFields[field].toLowerCase()).join(', ')}. Upload clearer scans before saving.`);
    }
    const evidence = documents.map(doc => reviewedExtractionValues(doc.extraction));
    if (documents.every(doc => doc.evidenceOnly)) throw new Error('Select at least one document to save.');
    const passportEvidence = evidence[documents.findIndex(doc => !doc.evidenceOnly && doc.extraction.kind === 'passport')];
    passportChange = Boolean(employeeIdentity && passportEvidence?.passportNumber &&
      identityMatchValue('passportNumber', employeeIdentity.passportNumber || '') !== identityMatchValue('passportNumber', passportEvidence.passportNumber));
    if ((vaultManual || passportChange) && (!employeeIdentity || !hasMatchingEmiratesIdProof(documents, employeeIdentity))) {
      return reply({ error: 'Add a separate Emirates ID scan matching the selected employee, then verify the documents again.',
        code: 'IDENTITY_PROOF_REQUIRED' }, 422);
    }
    try {
      verifyDocumentIdentity(evidence, employeeIdentity, passportChange);
    } catch (error) {
      if (vault && action === 'save') {
        return reply({ error: (error as Error).message, code: 'REVIEW_REQUIRED' }, 422);
      }
      throw error;
    }
    if (passportChange && action === 'save' && raw.confirmPassportChange !== true) {
      throw new Error('Confirm the proposed passport number change before saving.');
    }
    evidenceIdentity = {};
    for (const field of identityFields) {
      const value = evidence.find(values => values[field])?.[field];
      if (value) evidenceIdentity[field] = value;
    }
    if (!employeeId) {
      const submittedName = normalizeField('fullName', raw.details?.fullName);
      if (!evidenceIdentity.fullName || !submittedName ||
          identityMatchValue('fullName', submittedName) !== identityMatchValue('fullName', evidenceIdentity.fullName)) {
        throw new Error('Full legal name must match verified document evidence. Upload a clearer scan and run extraction again.');
      }
    }
    if (!employeeId && !evidenceIdentity.emiratesId && !evidenceIdentity.passportNumber && !evidenceIdentity.dateOfBirth) {
      throw new Error('Include a readable Emirates ID, passport number or date of birth for duplicate checks.');
    }
    const fullName = employeeId ? '' : evidenceIdentity.fullName || '';
    const branchId = text(raw.details?.branchId);
    const state = text(raw.details?.state);
    const designation = text(raw.details?.designation);
    const contractorType = text(raw.details?.contractorType);
    const vendorName = text(raw.details?.vendorName);
    const joiningDate = text(raw.details?.joiningDate);
    const mobile = text(raw.details?.mobile);
    details = { fullName, branchId, state, designation, contractorType, vendorName, joiningDate, mobile };
    if (!employeeId && (!fullName || !branchId || !employeeStates.includes(state) || !designation || designation.length > 100 || !contractorType || vendorName.length > 100 ||
      (mobile && !/^\+?[0-9 ()-]{7,25}$/.test(mobile)) || (joiningDate && !normalizeField('issueDate', joiningDate)))) {
      throw new Error('Complete the required employee details and check the joining date and mobile number.');
    }
  } catch (error) {
    return reply({ error: error instanceof Error ? error.message : 'Invalid review.' }, 422);
  }

  const documentsToSave = documents.filter(doc => !doc.evidenceOnly);
  const uniqueKinds = new Set<string>();
  const metadata = [];
  for (const [index, doc] of documentsToSave.entries()) {
    const kind = doc.extraction.kind === 'emirates_id' && doc.extraction.side === 'back' ? 'emirates_id_back' : doc.extraction.kind;
    if (uniqueKinds.has(kind)) return reply({ error: 'Select one file per document type or combine its pages into one PDF.' }, 422);
    uniqueKinds.add(kind);
    const number = kind.startsWith('emirates_id') ? doc.values.emiratesId : kind === 'passport' ? doc.values.passportNumber : doc.values.number;
    // Object names depend only on the authenticated scope, request, file
    // position and content. Retrying an interrupted batch reuses its objects.
    metadata.push({
      kind, number: number || null, issue_date: doc.values.issueDate || null, expiry_date: doc.values.expiryDate || null,
      file_name: (doc.file?.name || '').replace(/[^a-zA-Z0-9._-]/g, '_').slice(-120) || 'document',
      mime_type: doc.file?.type, file_size: doc.file?.size, checksum: doc.digest,
      storage_path: `documents/${tenant}/employees/smart/${hash(session.userId).slice(0, 24)}/${requestId}/${index}-${doc.digest}`,
    });
  }
  const attributes = Object.assign({}, ...documents.map(doc => Object.fromEntries(Object.entries(doc.values)
    .filter(([field]) => field === 'gender' || field === 'nationality'))));
  const databaseIdentity = { ...attributes, ...evidenceIdentity, evidence: evidenceIdentity };
  const fingerprint = hash(JSON.stringify({ employeeId, details, databaseIdentity, metadata }));
  if (action === 'save') {
    if (!env.R2_BUCKET) return reply({ error: 'Private document storage is unavailable.' }, 503);
    try {
      for (const [index, doc] of documentsToSave.entries()) {
        await env.R2_BUCKET.put(metadata[index].storage_path, doc.bytes, { httpMetadata: { contentType: doc.file?.type } });
      }
    } catch {
      return reply({ error: 'Document storage was interrupted. Retry Save Employee with the same files.' }, 503);
    }
  }
  const { data, error } = await db.rpc('pixel_smart_employee_documents', {
    p_tenant: tenant, p_actor: session.userId, p_employee: employeeId || null, p_request: requestId,
    p_fingerprint: fingerprint, p_identity: databaseIdentity, p_details: details, p_documents: metadata,
    p_preview: action === 'review', p_existing_identity: employeeIdentity || {},
  });
  if (error) {
    const known: Record<string, [string, number]> = {
      PX001: ['An employee with this Emirates ID or passport number already exists.', 409],
      PX002: ['Employee details changed. Reopen the profile and run extraction again.', 409],
      PX003: ['Employee reference data or document types need attention. Check the selected branch and contractor.', 422],
      PX004: ['This upload reference was already used with different details. Start a new upload.', 409],
      PX007: ['The proposed identity does not match verified document evidence.', 422],
      PX006: ['This file is already in the document history.', 409],
      PX005: ['Multiple existing records match a document type. Resolve them in the document vault first.', 409],
    };
    const [message, status] = known[error.code] || ['The employee document transaction is unavailable. Retry with the same files.', 503];
    return reply({ error: message, ...(error.code === 'PX002' ? { code: 'REVIEW_REQUIRED' } : {}) }, status);
  }
  return reply(action === 'review' ? { ...data, passportChange } : data, action === 'save' ? 201 : 200);
}
