begin;
insert into tenants (id,code,name,company_admin_email,company_admin_name)
values ('company_pixel_syntax','PIXEL','Synthetic Pixel','pixel@example.invalid','Synthetic Reviewer'),
       ('other_tenant','OTHER','Synthetic Other','other@example.invalid','Synthetic Reviewer');
insert into employees (id,tenant_id,employee_code,first_name,last_name,full_name,is_archived)
values ('test_employee','company_pixel_syntax','ALL0001','Synthetic','First','Synthetic First',false),
       ('test_other','company_pixel_syntax','ALL0002','Synthetic','Second','Synthetic Second',false),
       ('test_foreign','other_tenant','ALL0001','Synthetic','Foreign','Synthetic Foreign',false);
insert into document_types (id,tenant_id,code,name,entity_type,category,is_mandatory,is_active)
values ('test_passport','company_pixel_syntax','PASSPORT','Passport','EMPLOYEE','EMPLOYEE',true,true),
       ('test_visa','company_pixel_syntax','VISA','Visa','EMPLOYEE','EMPLOYEE',false,true),
       ('test_foreign_type','other_tenant','PASSPORT','Passport','EMPLOYEE','EMPLOYEE',true,true);
set local role service_role;
do $$
declare
  original jsonb;
  renewed jsonb;
begin
  original := public.allied_save_employee_document('company_pixel_syntax','test_employee','test_passport',null,
    'original.pdf','application/pdf',20,'documents/company_pixel_syntax/employees/smart/test-file','same-bytes','synthetic-reviewer');
  begin
    perform public.allied_save_employee_document('company_pixel_syntax','test_other','test_visa',null,
      'duplicate.pdf','application/pdf',20,'documents/company_pixel_syntax/employees/smart/test-duplicate','same-bytes','synthetic-reviewer');
    raise exception 'Cross-document duplicate should be rejected';
  exception when sqlstate 'PX006' then null;
  end;
  assert (select count(*) from entity_documents where tenant_id = 'company_pixel_syntax') = 1;
  renewed := public.allied_save_employee_document('company_pixel_syntax','test_employee','test_passport',original->>'id',
    'renewal.pdf','application/pdf',20,'documents/company_pixel_syntax/employees/smart/test-renewal','new-bytes','synthetic-reviewer');
  assert (renewed->>'current_version_number')::integer = 2;
  assert (select count(*) from document_versions where document_id = original->>'id') = 2;
  perform public.allied_save_employee_document('other_tenant','test_foreign','test_foreign_type',null,
    'tenant-copy.pdf','application/pdf',20,'documents/other_tenant/employees/smart/test-copy','same-bytes','synthetic-reviewer');
  assert (select count(*) from document_files where checksum = 'same-bytes') = 2;
end $$;
do $$
declare
  tenant constant text := 'company_pixel_syntax';
  actor constant text := 'synthetic-reviewer';
  employee constant text := 'test_employee';
  before_identity constant jsonb := '{"fullName":"Synthetic First","emiratesId":"784199000000001","passportNumber":"ZX0000000","dateOfBirth":"1990-01-01"}';
  renewal_identity constant jsonb := before_identity || '{"passportNumber":"ZX0000009"}'::jsonb;
  later_identity constant jsonb := before_identity - 'passportNumber';
  renewed_files constant jsonb := '[{"kind":"passport","number":"ZX0000009","expiry_date":"2032-01-01","mime_type":"application/pdf","file_size":20,"file_name":"new-passport.pdf","storage_path":"documents/company_pixel_syntax/employees/smart/renewed","checksum":"passport-renewed"}]';
  later_files constant jsonb := '[{"kind":"visa","number":"VISA001","mime_type":"application/pdf","file_size":20,"file_name":"later-visa.pdf","storage_path":"documents/company_pixel_syntax/employees/smart/later","checksum":"later-visa"}]';
  renewal_request uuid := gen_random_uuid();
  result jsonb;
begin
  update public.employees set emirates_id_number = '784199000000001', passport_number = 'ZX0000000',
    date_of_birth = '1990-01-01' where tenant_id = tenant and id = employee;
  result := public.pixel_smart_employee_documents(tenant, actor, employee, renewal_request, 'renewal',
    renewal_identity || jsonb_build_object('evidence',renewal_identity), '{}', renewed_files, false, before_identity);
  assert result#>>'{employee,passport_number}' = 'ZX0000009';
  result := public.pixel_smart_employee_documents(tenant, actor, employee, renewal_request, 'renewal',
    renewal_identity || jsonb_build_object('evidence',renewal_identity), '{}', renewed_files, false, renewal_identity);
  assert result#>>'{employee,passport_number}' = 'ZX0000009';
  begin
    perform public.pixel_smart_employee_documents(tenant, actor, employee, gen_random_uuid(), 'stale',
      later_identity || jsonb_build_object('evidence',later_identity), '{}', later_files, false, before_identity);
    raise exception 'Stale identity snapshot should be rejected';
  exception when sqlstate 'PX002' then null;
  end;
  result := public.pixel_smart_employee_documents(tenant, actor, employee, gen_random_uuid(), 'later',
    later_identity || jsonb_build_object('evidence',later_identity), '{}', later_files, false, renewal_identity);
  assert result#>>'{employee,visa_number}' = 'VISA001';
  assert (select count(*) from public.document_files where checksum = 'passport-renewed') = 1;
  assert (select count(*) from public.document_files where checksum = 'later-visa') = 1;
end $$;
rollback;
