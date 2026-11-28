-- Review and run only on the intended Pixel database after disabling Smart Upload
-- and draining in-flight requests. This is a compatibility rollback.
begin;
revoke execute on function public.pixel_smart_employee_documents(text,text,text,uuid,text,jsonb,jsonb,jsonb,boolean,jsonb) from service_role;
commit;

-- Keep joining_date nullable and retain version dates and idempotency receipts.
-- Restoring NOT NULL would reject existing rows with a legitimately unknown date.
-- Keep committed employee and document rows and their private R2 originals.
-- To restore the feature, regrant this function to service_role on the intended
-- Pixel database, restore the gateway entry, and repeat staging verification.
