-- Pixel Phase 2. Install after the Phase 1 smart-document transaction.
create index if not exists pixel_document_files_tenant_checksum_idx
  on public.document_files (tenant_id, checksum) where checksum is not null;

create function public.pixel_reject_duplicate_smart_document()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  -- Smart saves already hold the tenant transaction lock from Phase 1.
  if new.tenant_id = 'company_pixel_syntax' and new.checksum is not null
    and starts_with(new.storage_path, 'documents/' || new.tenant_id || '/employees/smart/')
    and exists (
      select 1 from public.document_files file
      where file.tenant_id = new.tenant_id and file.checksum = new.checksum
    )
  then
    raise exception 'Original already registered in this vault' using errcode = 'PX006';
  end if;
  return new;
end;
$$;
revoke all on function public.pixel_reject_duplicate_smart_document() from public, anon, authenticated;
grant execute on function public.pixel_reject_duplicate_smart_document() to service_role;

create trigger pixel_vault_smart_duplicate
  before insert on public.document_files
  for each row execute function public.pixel_reject_duplicate_smart_document();
