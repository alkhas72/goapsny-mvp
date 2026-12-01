-- Сторож служебной таблицы PostGIS `public.spatial_ref_sys` (справочник систем
-- координат, 8500 строк, наших данных в нём нет).
--
-- Зачем. Таблица принадлежит `supabase_admin` и стоит в `public` без RLS, а роли
-- `anon` и `authenticated` получили на неё полные права от владельца. Советник
-- Supabase показывает это как `rls_disabled_in_public`: посторонний с открытым
-- ключом мог бы править и удалять строки справочника, а от него зависит запись
-- координат мест (`places.location`, geography 4326).
--
-- Почему триггер. Роль `postgres` не владелец: `alter table … enable row level
-- security` отвечает «must be owner of table», `revoke` чужую выдачу прав не
-- снимает (проверено 1.12.2026 на боевой базе пробой с откатом). Право TRIGGER
-- на таблицу у `postgres` есть.
--
-- Что делает. Запись, правка, удаление и очистка справочника от имени `anon` и
-- `authenticated` отклоняются. Чтение не тронуто: PostGIS читает справочник от
-- имени вызывающего. Остальные роли (`postgres`, `supabase_admin`,
-- `service_role`) работают как раньше, обновление PostGIS не задето.
--
-- Откат: supabase/rollback/2026-12-01_guard_spatial_ref_sys_down.sql. Снять
-- сам триггер может только владелец таблицы, поэтому откат делает сторожа
-- пропускающим всё.

create or replace function public.tg_guard_spatial_ref_sys()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('anon', 'authenticated') then
    raise exception 'spatial_ref_sys is read-only'
      using errcode = '42501';
  end if;
  return null;
end;
$$;

revoke all on function public.tg_guard_spatial_ref_sys() from public, anon, authenticated;

do $$
begin
  if not exists (
    select 1 from pg_trigger
    where tgrelid = 'public.spatial_ref_sys'::regclass
      and tgname = 'guard_spatial_ref_sys_write'
  ) then
    create trigger guard_spatial_ref_sys_write
      before insert or update or delete on public.spatial_ref_sys
      for each statement execute function public.tg_guard_spatial_ref_sys();
  end if;

  if not exists (
    select 1 from pg_trigger
    where tgrelid = 'public.spatial_ref_sys'::regclass
      and tgname = 'guard_spatial_ref_sys_truncate'
  ) then
    create trigger guard_spatial_ref_sys_truncate
      before truncate on public.spatial_ref_sys
      for each statement execute function public.tg_guard_spatial_ref_sys();
  end if;
end;
$$;
