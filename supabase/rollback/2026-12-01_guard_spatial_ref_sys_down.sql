-- Откат миграции 20261201190000_guard_spatial_ref_sys.sql.
--
-- Снять триггер с `public.spatial_ref_sys` может только владелец таблицы
-- (`supabase_admin`), роль `postgres` этого не может. Поэтому откат оставляет
-- триггеры на месте и делает сторожа пропускающим: права на таблицу снова
-- такие, какими их выдал Supabase.

create or replace function public.tg_guard_spatial_ref_sys()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  return null;
end;
$$;
