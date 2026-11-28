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
rollback;
