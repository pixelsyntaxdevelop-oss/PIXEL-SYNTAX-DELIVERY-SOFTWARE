import { normalizeField } from '../src/lib/smartEmployeeDocuments';

function optionalText(value: unknown) {
  return typeof value === 'string' ? value.trim() || null : null;
}

/** Explicit nulls prevent database defaults from filling undocumented identity fields. */
export function manualEmployeeIdentity(raw: Record<string, unknown>) {
  const date = (label: string, ...values: unknown[]) => {
    const input = values.map(optionalText).find(Boolean);
    if (!input) return null;
    const normalized = normalizeField('issueDate', input);
    if (!normalized) throw new Error(`${label} must be a valid date in YYYY-MM-DD format.`);
    return normalized;
  };
  return {
    joining_date: date('Joining date', raw.joining_date, raw.joiningDate),
    date_of_birth: date('Date of birth', raw.date_of_birth, raw.dob),
    nationality: optionalText(raw.nationality),
    gender: optionalText(raw.gender),
    emirates_id_number: optionalText(raw.emirates_id_number) || optionalText(raw.uniqueId),
    emirates_id_expiry: date('Emirates ID expiry', raw.emirates_id_expiry),
    passport_number: optionalText(raw.passport_number) || optionalText(raw.passportNo),
    passport_expiry: date('Passport expiry', raw.passport_expiry, raw.passportExpiry),
    passport_receive_date: date('Passport receipt date', raw.passport_receive_date, raw.passportReceiveDate),
    visa_number: optionalText(raw.visa_number),
    visa_expiry: date('Visa expiry', raw.visa_expiry),
    driving_license_number: optionalText(raw.driving_license_number),
    driving_license_expiry: date('Driving licence expiry', raw.driving_license_expiry),
  };
}
