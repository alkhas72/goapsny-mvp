-- Проверка: навигация, ступени и двери внутри, поручни в карточке картографа.
-- Запуск на чистой базе после всех миграций:
--   psql -v ON_ERROR_STOP=1 -d <база> -f supabase/tests/mapper_more_answers.sql
-- Скрипт ничего не оставляет: всё в одной транзакции с откатом в конце.

begin;

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000000c1', 'volunteer-c@example.test');
insert into public.profiles (id, role) values
  ('00000000-0000-4000-8000-0000000000c1', 'public_user')
on conflict (id) do update set role = excluded.role;

create function pg_temp.act_as(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on all functions in schema pg_temp to anon, authenticated;

select pg_temp.act_as('00000000-0000-4000-8000-0000000000c1');
insert into storage.objects (bucket_id, name, owner) values
  ('place-photos', 'cccccccc-1111-4111-8111-111111111111/facade.jpg', '00000000-0000-4000-8000-0000000000c1'),
  ('place-photos', 'cccccccc-2222-4222-8222-222222222222/facade.jpg', '00000000-0000-4000-8000-0000000000c1');

-- 1. Ответы ложатся в details.mapper рядом с прежними отметками.
do $$
declare r public.places;
begin
  r := public.submit_mapper_place(
    p_place_id     => 'cccccccc-1111-4111-8111-111111111111',
    p_name         => 'Аптека «Здоровье»',
    p_category     => 'health',
    p_lat          => 43.0031,
    p_lng          => 41.0189,
    p_storage_path => 'cccccccc-1111-4111-8111-111111111111/facade.jpg',
    p_status       => 'yellow',
    p_toilet       => 'yes',
    p_elevator     => 'yes',
    p_more         => '{"navigation":"yes","inside_steps":"no","inside_doors_wide":"yes","toilet_grab_bars":"no","toilet_door_wide":"no"}'
  );
  assert r.details -> 'mapper' ->> 'navigation' = 'yes', 'навигация';
  assert r.details -> 'mapper' ->> 'inside_steps' = 'no', 'ступени внутри';
  assert r.details -> 'mapper' ->> 'inside_doors_wide' = 'yes', 'двери внутри';
  assert r.details -> 'mapper' ->> 'toilet_grab_bars' = 'no', 'поручни';
  assert r.details -> 'mapper' ->> 'toilet_door_wide' = 'no', 'дверь в туалет';
  assert r.details -> 'mapper' ->> 'elevator' = 'yes', 'прежняя отметка на месте';
end $$;

-- 2. Неизвестный ключ, ответ не «да / нет», поручни без туалета — отказ.
do $$
declare bad jsonb;
begin
  foreach bad in array array[
    '{"parking":"yes"}'::jsonb,
    '{"navigation":"maybe"}'::jsonb,
    '{"navigation":true}'::jsonb,
    '["navigation"]'::jsonb,
    '{"toilet_grab_bars":"yes"}'::jsonb,
    '{"toilet_door_wide":"yes"}'::jsonb
  ] loop
    begin
      perform public.submit_mapper_place(
        p_place_id     => 'cccccccc-2222-4222-8222-222222222222',
        p_name         => 'Кафе',
        p_category     => 'health',
        p_lat          => 43.0031,
        p_lng          => 41.0189,
        p_storage_path => 'cccccccc-2222-4222-8222-222222222222/facade.jpg',
        p_status       => 'green',
        p_more         => bad
      );
      raise exception 'принят неверный ответ: %', bad;
    exception when sqlstate '22P02' then
      null;
    end;
  end loop;
end $$;

-- 3. Прежний вызов без p_more работает.
do $$
declare r public.places;
begin
  r := public.submit_mapper_place(
    p_place_id     => 'cccccccc-2222-4222-8222-222222222222',
    p_name         => 'Кафе',
    p_category     => 'health',
    p_lat          => 43.0031,
    p_lng          => 41.0189,
    p_storage_path => 'cccccccc-2222-4222-8222-222222222222/facade.jpg',
    p_status       => 'green'
  );
  assert not (r.details -> 'mapper' ? 'navigation'), 'без ответов ключей нет';
end $$;

rollback;
