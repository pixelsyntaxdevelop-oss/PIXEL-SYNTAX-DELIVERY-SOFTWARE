-- Apply only to the Pixel Syntax database after owner approval.
alter table public.employees alter column joining_date drop not null;
alter table public.document_versions add column if not exists issue_date date;
alter table public.document_versions add column if not exists expiry_date date;

create table public.pixel_smart_upload_receipts (
  tenant_id text not null,
  actor_id text not null,
  request_id uuid not null,
  employee_id text not null,
  fingerprint text not null,
  created_at timestamptz not null default now(),
  primary key (tenant_id, actor_id, request_id)
);
alter table public.pixel_smart_upload_receipts enable row level security;
revoke all on table public.pixel_smart_upload_receipts from public, anon, authenticated;
grant select, insert on table public.pixel_smart_upload_receipts to service_role;

create function public.pixel_smart_employee_documents(
  p_tenant text, p_actor text, p_employee text, p_request uuid,
  p_fingerprint text, p_identity jsonb, p_details jsonb, p_documents jsonb,
  p_preview boolean, p_existing_identity jsonb
) returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  emp public.employees%rowtype;
  receipt public.pixel_smart_upload_receipts%rowtype;
  existing public.entity_documents%rowtype;
  item jsonb;
  saved jsonb;
  employee_key text := p_employee;
  code text;
  kind text;
  type_id text;
  type_codes text[];
  type_label text;
  existing_ids text[];
  file_name_value text;
  number_value text;
  issued date;
  expires date;
  eis text := nullif(regexp_replace(p_identity->>'emiratesId', '[^0-9]', '', 'g'), '');
  pass text := nullif(upper(regexp_replace(p_identity->>'passportNumber', '[^a-zA-Z0-9]', '', 'g')), '');
  evidence_eis text := nullif(regexp_replace(p_identity#>>'{evidence,emiratesId}', '[^0-9]', '', 'g'), '');
  evidence_pass text := nullif(upper(regexp_replace(p_identity#>>'{evidence,passportNumber}', '[^a-zA-Z0-9]', '', 'g')), '');
  vendor_required boolean;
  vendor_name text := nullif(trim(p_details->>'vendorName'), '');
  contractor_type text := p_details->>'contractorType';
  branch_key text := p_details->>'branchId';
  passport_doc jsonb;
  emirates_doc jsonb;
  visa_doc jsonb;
  licence_doc jsonb;
begin
  if p_tenant <> 'company_pixel_syntax' or nullif(p_actor, '') is null then
    raise exception 'Invalid Pixel Syntax scope' using errcode = 'PX003';
  end if;
  -- The Worker verifies signed extraction and forwards its canonical values.
  -- Reject disagreement at the database boundary as well.
  if p_identity->>'fullName' is distinct from p_identity#>>'{evidence,fullName}'
    or p_identity->>'emiratesId' is distinct from p_identity#>>'{evidence,emiratesId}'
    or p_identity->>'passportNumber' is distinct from p_identity#>>'{evidence,passportNumber}'
    or p_identity->>'dateOfBirth' is distinct from p_identity#>>'{evidence,dateOfBirth}'
    or (employee_key is null and (nullif(btrim(p_details->>'fullName'), '') is null
      or p_details->>'fullName' is distinct from p_identity#>>'{evidence,fullName}'
      or (evidence_eis is null and evidence_pass is null and p_identity#>>'{evidence,dateOfBirth}' is null)))
    or exists (select 1 from jsonb_array_elements(p_documents) as files(file)
      where (file->>'kind' in ('emirates_id', 'emirates_id_back') and file->>'number' is not null
        and file->>'number' is distinct from p_identity#>>'{evidence,emiratesId}')
      or (file->>'kind' = 'passport' and file->>'number' is not null
        and file->>'number' is distinct from p_identity#>>'{evidence,passportNumber}'))
  then
    raise exception 'Identity disagrees with verified document evidence' using errcode = 'PX007';
  end if;
  -- Serialize duplicate checks, renewal version selection and receipt creation.
  if not p_preview then
    perform pg_advisory_xact_lock(hashtextextended('pixel-smart-upload:' || p_tenant, 0));
    select * into receipt from public.pixel_smart_upload_receipts
      where tenant_id = p_tenant and actor_id = p_actor and request_id = p_request;
    if found then
      if receipt.fingerprint is distinct from p_fingerprint then
        raise exception 'Upload already used' using errcode = 'PX004';
      end if;
      return jsonb_build_object('employee', (select to_jsonb(e) from public.employees e
        where e.tenant_id = p_tenant and e.id = receipt.employee_id and not e.is_archived));
    end if;
  end if;

  if employee_key is not null then
    select * into emp from public.employees e
      where e.tenant_id = p_tenant and e.id = employee_key and not e.is_archived for update;
    if not found
        or emp.full_name is distinct from p_existing_identity->>'fullName'
        or nullif(emp.emirates_id_number, '') is distinct from p_existing_identity->>'emiratesId'
        or nullif(emp.passport_number, '') is distinct from p_existing_identity->>'passportNumber'
        or emp.date_of_birth is distinct from (p_existing_identity->>'dateOfBirth')::date then
      raise exception 'Employee identity changed' using errcode = 'PX002';
    end if;
  else
    if not exists (select 1 from public.branches b where b.id = branch_key and b.tenant_id = p_tenant and b.is_active) then
      raise exception 'Invalid branch' using errcode = 'PX003';
    end if;
    select coalesce(t.requires_vendor_company, false) into vendor_required
      from public.visa_contractor_types t
      where t.tenant_id = p_tenant and t.name = contractor_type and t.is_active limit 1;
    if not found then
      if contractor_type = 'Own' then vendor_required := false;
      elsif contractor_type = 'Contractor' then vendor_required := true;
      else raise exception 'Invalid contractor type' using errcode = 'PX003';
      end if;
    end if;
    if vendor_required and vendor_name is null then
      raise exception 'Contractor company is required' using errcode = 'PX003';
    end if;
  end if;
  if exists (select 1 from public.employees e where e.tenant_id = p_tenant
    and e.id is distinct from employee_key and (
      regexp_replace(e.emirates_id_number, '[^0-9]', '', 'g') in (eis, evidence_eis)
      or upper(regexp_replace(e.passport_number, '[^a-zA-Z0-9]', '', 'g')) in (pass, evidence_pass)
      or (eis is null and pass is null and e.date_of_birth = (p_identity->>'dateOfBirth')::date
          and lower(btrim(e.full_name)) = lower(btrim(p_details->>'fullName')))
    )) then
    raise exception 'Duplicate employee' using errcode = 'PX001';
  end if;
  if p_preview then return jsonb_build_object('ready', true); end if;

  select value into passport_doc from jsonb_array_elements(p_documents) where value->>'kind' = 'passport';
  select value into emirates_doc from jsonb_array_elements(p_documents) where value->>'kind' = 'emirates_id';
  if emirates_doc is null then
    select value into emirates_doc from jsonb_array_elements(p_documents) where value->>'kind' = 'emirates_id_back';
  end if;
  select value into visa_doc from jsonb_array_elements(p_documents) where value->>'kind' = 'visa';
  select value into licence_doc from jsonb_array_elements(p_documents) where value->>'kind' = 'driving_license';

  if employee_key is null then
    employee_key := 'emp_' || replace(gen_random_uuid()::text, '-', '');
    -- Match the current Pixel Syntax master-employee code series.
    select 'ALL' || lpad(next_code::text, greatest(4, length(next_code::text)), '0') into code
    from (select coalesce(max(substring(employee_code from 4)::bigint), 0) + 1 as next_code
          from public.employees where tenant_id = p_tenant and employee_code ~ '^ALL[0-9]{1,17}$') as codes;
    insert into public.employees (
      id, tenant_id, employee_code, first_name, last_name, full_name, branch_id, state,
      designation, job_title, contractor, contractor_id, visa_contractor_type, joining_date,
      personal_mobile, nationality, gender, date_of_birth, emirates_id_number, passport_number,
      current_status, passport_status, is_archived, created_by, updated_by
    ) values (
      employee_key, p_tenant, code, left(split_part(p_details->>'fullName', ' ', 1), 100),
      left(coalesce(nullif(substr(p_details->>'fullName', strpos(p_details->>'fullName', ' ') + 1), ''), p_details->>'fullName'), 100),
      p_details->>'fullName', branch_key, p_details->>'state', p_details->>'designation', p_details->>'designation',
      case when vendor_required then vendor_name else contractor_type end, contractor_type, contractor_type,
      nullif(p_details->>'joiningDate', '')::date, nullif(p_details->>'mobile', ''),
      p_identity->>'nationality', p_identity->>'gender', (p_identity->>'dateOfBirth')::date,
      p_identity->>'emiratesId', p_identity->>'passportNumber', 'Available / Unassigned', 'With Rider',
      false, p_actor, p_actor
    );
  end if;

  for item in select value from jsonb_array_elements(p_documents) loop
    kind := item->>'kind';
    case kind
      when 'emirates_id' then type_codes := array['EMIRATESID','EID','EMIRATESIDCARD']; type_label := 'Emirates ID';
      when 'emirates_id_back' then type_codes := array['EMIRATESIDBACK','EIDBACK']; type_label := 'Emirates ID Back';
      when 'passport' then type_codes := array['PASSPORT']; type_label := 'Passport';
      when 'visa' then type_codes := array['RESIDENCEVISA','RESIDENCYVISA','UAEVISA','VISA']; type_label := 'Residence Visa';
      when 'driving_license' then type_codes := array['DRIVINGLICENSE','DRIVINGLICENCE','DRIVERLICENSE','LICENSE','DL']; type_label := 'Driving Licence';
      when 'labour_card' then type_codes := array['LABOURCARD','LABORCARD','WORKPERMIT','LABOURCARDWORKPERMIT','LABOR','LABOUR']; type_label := 'Labour Card / Work Permit';
      else raise exception 'Invalid document type' using errcode = 'PX003';
    end case;
    select t.id into type_id from public.document_types t
      where t.tenant_id = p_tenant and t.is_active and t.category = 'EMPLOYEE'
        and (regexp_replace(upper(t.code), '[^A-Z0-9]', '', 'g') = any(type_codes)
         or regexp_replace(upper(t.name), '[^A-Z0-9]', '', 'g') = any(type_codes))
      order by exists (select 1 from public.entity_documents d
        where d.tenant_id = p_tenant and d.entity_id = employee_key and d.entity_type = 'Employee'
          and d.document_type_id = t.id and not d.is_archived) desc, t.id limit 1;
    if kind = 'emirates_id_back' and type_id is null then
      -- Reuse the legacy back slot when both images share the Emirates ID type.
      select d.document_type_id into type_id
        from public.entity_documents d
        join public.document_types t on t.id = d.document_type_id and t.tenant_id = d.tenant_id
        join public.document_versions v on v.document_id = d.id and v.tenant_id = d.tenant_id and v.is_current
        where d.tenant_id = p_tenant and d.entity_type = 'Employee' and d.entity_id = employee_key
          and not d.is_archived and t.is_active and t.category = 'EMPLOYEE'
          and regexp_replace(upper(t.code), '[^A-Z0-9]', '', 'g') in ('EMIRATESID','EID','EMIRATESIDCARD')
          and starts_with(v.file_name, 'back__')
        order by d.id limit 1;
    end if;
    if type_id is null then
      type_id := 'dt_pixel_smart_' || kind;
      insert into public.document_types(id, tenant_id, code, name, entity_type, category, is_mandatory, is_active)
      values(type_id, p_tenant, 'PIXEL_SMART_' || upper(kind), type_label, 'EMPLOYEE', 'EMPLOYEE', false, true)
      on conflict (id) do nothing;
    end if;
    select array_agg(d.id) into existing_ids from public.entity_documents d
      where d.tenant_id = p_tenant and d.entity_type = 'Employee' and d.entity_id = employee_key
        and d.document_type_id = type_id and not d.is_archived
        and (kind not in ('emirates_id', 'emirates_id_back') or
          ((kind = 'emirates_id_back') = exists (
            select 1 from public.document_versions v
            where v.tenant_id = p_tenant and v.document_id = d.id and v.is_current and starts_with(v.file_name, 'back__')
          )));
    if cardinality(existing_ids) > 1 then
      raise exception 'Ambiguous document renewal' using errcode = 'PX005';
    end if;
    select * into existing from public.entity_documents where id = existing_ids[1] and tenant_id = p_tenant for update;
    file_name_value := case when kind = 'emirates_id_back' then 'back__' || (item->>'file_name')
      else regexp_replace(item->>'file_name', '^back__', '') end;
    if exists (select 1 from public.document_files f where f.tenant_id = p_tenant
        and f.document_id = existing.id and f.checksum = item->>'checksum') then
      -- Reusing old bytes would turn a historical document into a new renewal.
      -- Do not let that upload change the employee master or the active document.
      raise exception 'This file is already in the document history' using errcode = 'PX006';
    end if;
    number_value := nullif(item->>'number', '');
    issued := (item->>'issue_date')::date;
    expires := (item->>'expiry_date')::date;
    if existing.id is not null then
      update public.document_versions set issue_date = existing.issue_date, expiry_date = existing.expiry_date
        where tenant_id = p_tenant and document_id = existing.id and is_current;
    end if;
    saved := public.allied_save_employee_document(p_tenant, employee_key, type_id, existing.id,
      file_name_value, item->>'mime_type', (item->>'file_size')::bigint, item->>'storage_path', item->>'checksum', p_actor);
    update public.entity_documents set document_number = number_value,
      issue_date = issued, expiry_date = expires,
      status = case when expires is null then 'NO_EXPIRY'
        when expires < (now() at time zone 'Asia/Dubai')::date then 'EXPIRED' else 'VALID' end
      where tenant_id = p_tenant and id = saved->>'id';
    update public.document_versions set document_number = number_value,
      issue_date = issued, expiry_date = expires,
      replacement_reason = case when existing.id is null then 'Smart Upload' else 'Smart Upload renewal' end
      where tenant_id = p_tenant and id = saved->>'current_version_id';
  end loop;

  update public.employees set
    passport_number = coalesce(passport_doc->>'number', passport_number),
    passport_expiry = case when passport_doc is null then passport_expiry else (passport_doc->>'expiry_date')::date end,
    emirates_id_expiry = case when emirates_doc is null then emirates_id_expiry else (emirates_doc->>'expiry_date')::date end,
    visa_number = coalesce(visa_doc->>'number', visa_number),
    visa_expiry = case when visa_doc is null then visa_expiry else (visa_doc->>'expiry_date')::date end,
    driving_license_number = coalesce(licence_doc->>'number', driving_license_number),
    driving_license_expiry = case when licence_doc is null then driving_license_expiry else (licence_doc->>'expiry_date')::date end,
    updated_at = now(), updated_by = p_actor
    where tenant_id = p_tenant and id = employee_key returning * into emp;

  insert into public.pixel_smart_upload_receipts(tenant_id, actor_id, request_id, employee_id, fingerprint)
    values(p_tenant, p_actor, p_request, employee_key, p_fingerprint);
  return jsonb_build_object('employee', to_jsonb(emp));
end;
$$;
revoke all on function public.pixel_smart_employee_documents(text,text,text,uuid,text,jsonb,jsonb,jsonb,boolean,jsonb) from public, anon, authenticated;
grant execute on function public.pixel_smart_employee_documents(text,text,text,uuid,text,jsonb,jsonb,jsonb,boolean,jsonb) to service_role;
