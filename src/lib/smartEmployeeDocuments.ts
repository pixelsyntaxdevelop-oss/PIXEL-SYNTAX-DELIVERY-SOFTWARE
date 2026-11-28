export const documentKinds = {
  emirates_id: 'Emirates ID',
  passport: 'Passport',
  visa: 'Residence visa',
  driving_license: 'Driving licence',
  labour_card: 'Labour card / work permit',
  unknown: 'Unrecognized document',
} as const;

export const documentFields = {
  fullName: 'Full legal name',
  emiratesId: 'Emirates ID number',
  passportNumber: 'Passport number',
  dateOfBirth: 'Date of birth',
  nationality: 'Nationality',
  gender: 'Gender',
  number: 'Document number',
  issueDate: 'Issue date',
  expiryDate: 'Expiry date',
} as const;

export const identityFields = ['fullName', 'emiratesId', 'passportNumber', 'dateOfBirth'] as const;
export type IdentityField = typeof identityFields[number];

export const dateFields = ['dateOfBirth', 'issueDate', 'expiryDate'];
export type Kind = keyof typeof documentKinds;
export type Field = keyof typeof documentFields;
export type Values = Partial<Record<Field, string>>;
export type Extraction = {
  kind: Kind;
  side: 'front' | 'back' | 'both' | 'unspecified';
  fields: Partial<Record<Field, { value: string; confidence: 'high' | 'medium' | 'low' }>>;
};

export const employeeStates = ['Abu Dhabi', 'Al Ain', 'Dubai', 'Sharjah', 'Ajman', 'Umm Al Quwain', 'Ras Al Khaimah', 'Fujairah'];
export const maxDocumentBytes = 10 * 1024 * 1024;
export const maxDocuments = 6;

export function normalizeField(field: Field, raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const value = raw.normalize('NFKC').trim().replace(/\s+/g, ' ');
  if (!value || value.length > 150 || /[\u0000-\u001f\u007f]/.test(value)) return '';
  if (dateFields.includes(field)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
    const date = new Date(value);
    return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value ? value : '';
  }
  if (field === 'emiratesId') {
    const digits = value.replace(/[\s-]/g, '');
    return /^784\d{12}$/.test(digits) ? digits : '';
  }
  if (field === 'passportNumber' || field === 'number') {
    const number = value.toUpperCase().replace(/\s+/g, '');
    return /^[A-Z0-9][A-Z0-9/-]{2,39}$/.test(number) ? number : '';
  }
  if (field === 'gender') {
    return ({ male: 'Male', female: 'Female', other: 'Other' } as Record<string, string>)[value.toLowerCase()] || '';
  }
  return /\p{L}/u.test(value) ? value : '';
}

export function identityMatchValue(field: string, value: string) {
  const normalized = value.normalize('NFKC').trim().toUpperCase();
  if (field === 'emiratesId') return normalized.replace(/[\s-]/g, '');
  return normalized.replace(/\s+/g, field === 'fullName' ? ' ' : '');
}

export function identityConflicts(documents: Values[]) {
  return identityFields.filter(field =>
    new Set(documents.map(values => identityMatchValue(field, values[field] || '')).filter(Boolean)).size > 1);
}

export function extractedValues(extraction: Extraction): Values {
  return Object.fromEntries(Object.entries(extraction.fields).map(([key, field]) => [key, field.value]));
}

export function reviewedExtractionValues(extraction: Extraction): Values {
  return Object.fromEntries(Object.entries(extraction.fields)
    .filter(([field, value]) => !identityFields.includes(field as IdentityField) || value.confidence !== 'low')
    .map(([field, value]) => [field, value.value]));
}
