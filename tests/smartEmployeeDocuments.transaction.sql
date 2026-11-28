begin;
insert into branches values ('branch_main', 'company_pixel_syntax', 'Main', true), ('branch_other', 'different_tenant', 'Other', true);
insert into document_types values ('dt_passport', 'company_pixel_syntax', 'PASSPORT', 'Passport', 'EMPLOYEE', 'EMPLOYEE', true, true);
insert into employees (id, tenant_id, employee_code, full_name, emirates_id_number, is_archived)
values ('emp_other', 'different_tenant', 'ALL0001', 'Synthetic Different Tenant', '784199000000001', false);

set local role service_role;
do $$
declare
  tenant constant text := 'company_pixel_syntax';
  actor constant text := 'synthetic-reviewer';
  request_id constant uuid := '11111111-1111-4111-8111-111111111111';
  details constant jsonb := '{"fullName":"Synthetic Alice Example","branchId":"branch_main","state":"Dubai","designation":"Driver","contractorType":"Own","joiningDate":""}';
  person constant jsonb := '{"emiratesId":"784199000000001","passportNumber":"ZX0000000","dateOfBirth":"1990-01-01"}';
  files constant jsonb := '[
    {"kind":"passport","number":"ZX0000000","issue_date":"2025-01-01","expiry_date":"2030-01-01","file_name":"test-passport.pdf","mime_type":"application/pdf","file_size":20,"storage_path":"synthetic/passport","checksum":"passport-batch-1"},
    {"kind":"emirates_id","number":"784199000000001","expiry_date":"2030-03-01","file_name":"test-id.png","mime_type":"image/png","file_size":20,"storage_path":"synthetic/id","checksum":"id-batch-1"},
    {"kind":"labour_card","file_name":"test-labour.jpg","mime_type":"image/jpeg","file_size":20,"storage_path":"synthetic/labour","checksum":"labour-batch-1"}
  ]';
  renewal constant jsonb := '[{"kind":"passport","number":"ZX0000000","issue_date":"2026-01-01","expiry_date":"2031-01-01","file_name":"renewal.pdf","mime_type":"application/pdf","file_size":20,"storage_path":"synthetic/renewal","checksum":"passport-batch-2"}]';
  result jsonb;
  employee_id text;
  previous_identity jsonb;
begin
  assert (public.pixel_smart_employee_documents(tenant, actor, null, request_id, 'fingerprint-1', person, details, files, true, '{}')->>'ready')::boolean;
  assert not exists (select 1 from employees where tenant_id = tenant);
  begin
    perform public.pixel_smart_employee_documents(tenant, actor, null, request_id, 'fingerprint-1', person, details,
      files || '[{"kind":"unknown"}]'::jsonb, false, '{}');
    raise exception 'Partial failure should roll back';
  exception when sqlstate 'PX003' then null;
  end;
  assert not exists (select 1 from employees where tenant_id = tenant);
  assert not exists (select 1 from entity_documents where tenant_id = tenant);
  result := public.pixel_smart_employee_documents(tenant, actor, null, request_id, 'fingerprint-1', person, details, files, false, '{}');
  employee_id := result#>>'{employee,id}';
  assert employee_id is not null;
  assert result#>>'{employee,joining_date}' is null;
  assert result#>>'{employee,passport_expiry}' = '2030-01-01';
  assert (select count(*) from entity_documents where entity_id = employee_id and tenant_id = tenant) = 3;
  assert (select count(*) from document_files where tenant_id = tenant) = 3;
  assert exists (select 1 from entity_documents where entity_id = employee_id and expiry_date = '2030-03-01');
  assert exists (select 1 from entity_documents where entity_id = employee_id and document_number is null and expiry_date is null);
  assert (public.pixel_smart_employee_documents(tenant, actor, null, request_id, 'fingerprint-1', person, details, files, false, '{}')#>>'{employee,id}') = employee_id;
  assert (select count(*) from employees where tenant_id = tenant) = 1;
  begin
    perform public.pixel_smart_employee_documents(tenant, actor, null, gen_random_uuid(), 'new', person, details, files, false, '{}');
    raise exception 'Duplicate should be rejected';
  exception when sqlstate 'PX001' then null;
  end;
  begin
    perform public.pixel_smart_employee_documents(tenant, actor, 'emp_other', gen_random_uuid(), 'new', person, details, files, false, '{}');
    raise exception 'Cross-tenant employee should be rejected';
  exception when sqlstate 'PX002' then null;
  end;
  previous_identity := person || jsonb_build_object('fullName', 'Synthetic Alice Example');
  result := public.pixel_smart_employee_documents(tenant, actor, employee_id, gen_random_uuid(), 'renew', person, '{}', renewal, false, previous_identity);
  assert result#>>'{employee,passport_expiry}' = '2031-01-01';
  assert exists (select 1 from document_versions where tenant_id = tenant and expiry_date = '2030-01-01' and not is_current);
  assert exists (select 1 from document_versions where tenant_id = tenant and expiry_date = '2031-01-01' and is_current and replacement_reason = 'Smart Upload renewal');
  begin
    perform public.pixel_smart_employee_documents(tenant, actor, employee_id, gen_random_uuid(), 'repeat', person, '{}', renewal, false, previous_identity);
    raise exception 'Reusing historical bytes should be rejected';
  exception when sqlstate 'PX006' then null;
  end;
end $$;
reset role;
set local role authenticated;
do $$
begin
  assert not has_function_privilege(current_user, 'public.pixel_smart_employee_documents(text,text,text,uuid,text,jsonb,jsonb,jsonb,boolean,jsonb)', 'execute');
  assert not has_table_privilege(current_user, 'public.pixel_smart_upload_receipts', 'select');
end $$;
rollback;
