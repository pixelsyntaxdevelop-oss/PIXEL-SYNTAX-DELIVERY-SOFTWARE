-- Isolated compatibility fixture for the schema used by the Pixel Worker.
-- Run on an empty local database only, alongside the migration and transaction test.
create role anon;
create role authenticated;
create role service_role bypassrls;
create table tenants (id text primary key, code text, name text, company_admin_email text, company_admin_name text);
create table branches (id text primary key, tenant_id text, name text, is_active boolean, code text, city text);
create table visa_contractor_types (id text primary key, tenant_id text, name text, is_active boolean, requires_vendor_company boolean);
create table employees (
  id text primary key, tenant_id text not null, employee_code text not null, first_name text, last_name text, full_name text,
  branch_id text, state text, designation text, job_title text, contractor text, contractor_id text, visa_contractor_type text,
  joining_date date not null, personal_mobile text, nationality text, gender text, date_of_birth date, emirates_id_number text,
  passport_number text, passport_expiry date, emirates_id_expiry date, visa_number text, visa_expiry date,
  driving_license_number text, driving_license_expiry date, current_status text, passport_status text, is_archived boolean,
  created_by text, updated_by text, updated_at timestamptz, unique (tenant_id, employee_code)
);
create table document_types (
  id text primary key, tenant_id text, code text, name text, entity_type text, category text, is_mandatory boolean, is_active boolean
);
create table entity_documents (
  id text primary key, tenant_id text, entity_type text, entity_id text, entity_name text, document_type_id text, document_type_name text,
  document_number text, issue_date date, expiry_date date, status text, current_version_number integer, created_by text,
  created_at timestamptz, updated_by text, updated_at timestamptz, is_archived boolean
);
create table document_files (
  id text primary key, tenant_id text, document_id text, version_id text, file_name text, original_file_name text,
  mime_type text, file_size bigint, storage_path text, storage_provider text, checksum text, uploaded_by text, uploaded_at timestamptz
);
create table document_versions (
  id text primary key, tenant_id text, document_id text, version_number integer, document_number text, file_id text,
  file_name text, file_size text, mime_type text, storage_path text, replacement_reason text, is_current boolean,
  uploaded_by text, uploaded_at timestamptz
);
grant select, insert, update on all tables in schema public to service_role;
