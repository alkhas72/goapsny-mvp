-- Проверка: адрес, замечание о входе и дополнительные фото в карточке картографа.
-- Запуск на чистой базе после всех миграций:
--   psql -v ON_ERROR_STOP=1 -d <база> -f supabase/tests/mapper_address_extra_photos.sql
-- Скрипт ничего не оставляет: всё в одной транзакции с откатом в конце.

begin;

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000000b1', 'volunteer-b@example.test'),
  ('00000000-0000-4000-8000-0000000000b2', 'coordinator-b@example.test'),
  ('00000000-0000-4000-8000-0000000000b3', 'neighbour-b@example.test');
insert into public.profiles (id, role) values
  ('00000000-0000-4000-8000-0000000000b1', 'public_user'),
  ('00000000-0000-4000-8000-0000000000b2', 'coordinator'),
  ('00000000-0000-4000-8000-0000000000b3', 'public_user')
on conflict (id) do update set role = excluded.role;

create function pg_temp.act_as(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on all functions in schema pg_temp to anon, authenticated;

-- 1. Волонтёр: вход и четыре дополнительных фото, адрес по карте, замечание.
select pg_temp.act_as('00000000-0000-4000-8000-0000000000b1');
insert into storage.objects (bucket_id, name, owner) values
  ('place-photos', 'bbbbbbbb-1111-4111-8111-111111111111/facade.jpg',  '00000000-0000-4000-8000-0000000000b1'),
  ('place-photos', 'bbbbbbbb-1111-4111-8111-111111111111/extra-1.jpg', '00000000-0000-4000-8000-0000000000b1'),
  ('place-photos', 'bbbbbbbb-1111-4111-8111-111111111111/extra-2.jpg', '00000000-0000-4000-8000-0000000000b1'),
  ('place-photos', 'bbbbbbbb-1111-4111-8111-111111111111/extra-3.jpg', '00000000-0000-4000-8000-0000000000b1'),
  ('place-photos', 'bbbbbbbb-1111-4111-8111-111111111111/extra-4.jpg', '00000000-0000-4000-8000-0000000000b1');

do $$
declare r public.places;
begin
  r := public.submit_mapper_place(
    p_place_id       => 'bbbbbbbb-1111-4111-8111-111111111111',
    p_name           => 'Аптека «Здоровье»',
    p_category       => 'health',
    p_lat            => 43.0031,
    p_lng            => 41.0189,
    p_storage_path   => 'bbbbbbbb-1111-4111-8111-111111111111/facade.jpg',
    p_status         => 'red',
    p_steps_count    => 2,
    p_step_height_cm => 15,
    p_entrance_notes => '  Справа труба у порога  ',
    p_address        => E'  Сухум,   улица Гулиа \n ',
    p_address_source => 'map',
    p_extra_photos   => 4
  );
  assert r.address = 'Сухум, улица Гулиа', 'адрес одной строкой, без лишних пробелов';
  assert r.entrance_notes = 'Справа труба у порога', 'замечание о входе обрезано по краям';
  assert r.details -> 'mapper' ->> 'address_source' = 'map', 'источник адреса: карта';
  assert r.osm_tags ->> 'wheelchair:description' = 'Справа труба у порога', 'замечание идёт в описание для OSM';
  assert r.moderation_status = 'pending', 'карточка на проверке';
  assert (select count(*) from public.photos where place_id = r.id) = 5, 'вход и четыре дополнительных фото';
  assert (select array_agg(storage_path order by storage_path) from public.photos
          where place_id = r.id and kind = 'extra') = array[
            'bbbbbbbb-1111-4111-8111-111111111111/extra-1.jpg',
            'bbbbbbbb-1111-4111-8111-111111111111/extra-2.jpg',
            'bbbbbbbb-1111-4111-8111-111111111111/extra-3.jpg',
            'bbbbbbbb-1111-4111-8111-111111111111/extra-4.jpg'], 'дополнительные фото привязаны по своим путям';
end $$;

-- 2. Адрес без названного источника считается вписанным человеком; без адреса источника нет.
insert into storage.objects (bucket_id, name, owner) values
  ('place-photos', 'bbbbbbbb-2222-4222-8222-222222222222/facade.jpg', '00000000-0000-4000-8000-0000000000b1'),
  ('place-photos', 'bbbbbbbb-2323-4232-8232-232323232323/facade.jpg', '00000000-0000-4000-8000-0000000000b1');
do $$
declare r public.places;
begin
  r := public.submit_mapper_place(
    'bbbbbbbb-2222-4222-8222-222222222222', 'Кафе', 'food', 43, 41,
    'bbbbbbbb-2222-4222-8222-222222222222/facade.jpg', 'yellow',
    p_address => 'Гагра, улица Демерджипа, 10');
  assert r.address = 'Гагра, улица Демерджипа, 10', 'адрес сохранён';
  assert r.details -> 'mapper' ->> 'address_source' = 'person', 'источник по умолчанию: человек';
  assert r.entrance_notes is null, 'замечания нет';

  r := public.submit_mapper_place(
    'bbbbbbbb-2323-4232-8232-232323232323', 'Магазин', 'shops', 43, 41,
    'bbbbbbbb-2323-4232-8232-232323232323/facade.jpg', 'green',
    p_address => '   ', p_address_source => 'map');
  assert r.address is null, 'пустой адрес не пишется';
  assert not (r.details -> 'mapper' ? 'address_source'), 'без адреса нет и источника';
end $$;

-- 3. Прежние вызовы работают: двенадцать параметров и набор 25.11.
insert into storage.objects (bucket_id, name, owner) values
  ('place-photos', 'bbbbbbbb-3333-4333-8333-333333333333/facade.jpg', '00000000-0000-4000-8000-0000000000b1'),
  ('place-photos', 'bbbbbbbb-3434-4343-8343-343434343434/facade.jpg', '00000000-0000-4000-8000-0000000000b1'),
  ('place-photos', 'bbbbbbbb-3434-4343-8343-343434343434/toilet.jpg', '00000000-0000-4000-8000-0000000000b1');
do $$
declare r public.places;
begin
  r := public.submit_mapper_place(
    p_place_id => 'bbbbbbbb-3333-4333-8333-333333333333', p_name => 'Аптека',
    p_category => 'health', p_lat => 43, p_lng => 41,
    p_storage_path => 'bbbbbbbb-3333-4333-8333-333333333333/facade.jpg',
    p_status => 'green', p_steps_count => 0, p_ramp_type => 'none',
    p_subtype => 'Аптека', p_step_high => 'unknown', p_door_wide => 'yes');
  assert r.address is null and r.entrance_notes is null, 'прежний вызов адреса и замечания не пишет';
  assert (select count(*) from public.photos where place_id = r.id) = 1, 'у прежнего вызова одно фото';

  r := public.submit_mapper_place(
    p_place_id => 'bbbbbbbb-3434-4343-8343-343434343434', p_name => 'Поликлиника',
    p_category => 'health', p_lat => 43, p_lng => 41,
    p_storage_path => 'bbbbbbbb-3434-4343-8343-343434343434/facade.jpg',
    p_status => 'red', p_steps_count => 1, p_ramp_type => 'none',
    p_subtype => null, p_step_high => 'unknown', p_door_wide => 'unknown',
    p_step_height_cm => 12, p_door_width_cm => 76,
    p_step_height_source => 'photo', p_door_width_source => null,
    p_toilet => 'yes', p_toilet_accessible => 'partial', p_toilet_photos => 1,
    p_toilet_note => 'Узкая дверь', p_hand_wash => 'yes',
    p_accessible_parking => 'no', p_elevator => 'unknown');
  assert r.step_height_cm = 12 and r.toilet_exists = 'yes', 'набор 25.11 работает как раньше';
  assert (select count(*) from public.photos where place_id = r.id and kind = 'toilet') = 1, 'фото туалета привязано';
end $$;

-- 4. Отказы.
do $$
begin
  perform public.submit_mapper_place(
    'bbbbbbbb-4444-4444-8444-444444444444', 'X', 'food', 43, 41,
    'bbbbbbbb-4444-4444-8444-444444444444/facade.jpg', 'green', p_address => repeat('а', 201));
  raise exception 'адрес длиннее 200 знаков должен быть отклонён';
exception when invalid_text_representation then null;
end $$;
do $$
begin
  perform public.submit_mapper_place(
    'bbbbbbbb-4444-4444-8444-444444444444', 'X', 'food', 43, 41,
    'bbbbbbbb-4444-4444-8444-444444444444/facade.jpg', 'green', p_entrance_notes => repeat('б', 501));
  raise exception 'замечание длиннее 500 знаков должно быть отклонено';
exception when invalid_text_representation then null;
end $$;
do $$
begin
  perform public.submit_mapper_place(
    'bbbbbbbb-4444-4444-8444-444444444444', 'X', 'food', 43, 41,
    'bbbbbbbb-4444-4444-8444-444444444444/facade.jpg', 'green',
    p_address => 'Сухум', p_address_source => 'assistant');
  raise exception 'неизвестный источник адреса должен быть отклонён';
exception when invalid_text_representation then null;
end $$;
do $$
begin
  perform public.submit_mapper_place(
    'bbbbbbbb-4444-4444-8444-444444444444', 'X', 'food', 43, 41,
    'bbbbbbbb-4444-4444-8444-444444444444/facade.jpg', 'green', p_extra_photos => 5);
  raise exception 'больше четырёх дополнительных фото должно быть отклонено';
exception when invalid_text_representation then null;
end $$;
do $$
begin
  perform public.submit_mapper_place(
    'bbbbbbbb-4444-4444-8444-444444444444', 'X', 'food', 43, 41,
    'bbbbbbbb-4444-4444-8444-444444444444/facade.jpg', 'green', p_extra_photos => -1);
  raise exception 'отрицательное число фото должно быть отклонено';
exception when invalid_text_representation then null;
end $$;
insert into storage.objects (bucket_id, name, owner) values
  ('place-photos', 'bbbbbbbb-5555-4555-8555-555555555555/facade.jpg',  '00000000-0000-4000-8000-0000000000b1'),
  ('place-photos', 'bbbbbbbb-5555-4555-8555-555555555555/extra-1.jpg', '00000000-0000-4000-8000-0000000000b1');
do $$
begin
  perform public.submit_mapper_place(
    'bbbbbbbb-5555-4555-8555-555555555555', 'X', 'food', 43, 41,
    'bbbbbbbb-5555-4555-8555-555555555555/facade.jpg', 'green', p_extra_photos => 2);
  raise exception 'заявленное, но не загруженное дополнительное фото должно быть отклонено';
exception when foreign_key_violation then null;
end $$;
do $$
begin
  assert not exists (select 1 from public.places where id = 'bbbbbbbb-5555-4555-8555-555555555555'),
    'после отказа место не создано';
  assert not exists (select 1 from public.photos where storage_path like 'bbbbbbbb-5555-%'),
    'после отказа фото не привязаны';
end $$;

-- 5. Волонтёр не может положить чужое или лишнее.
do $$
begin
  insert into storage.objects (bucket_id, name, owner) values
    ('place-photos', 'bbbbbbbb-6666-4666-8666-666666666666/extra-5.jpg', '00000000-0000-4000-8000-0000000000b1');
  raise exception 'пятое дополнительное фото не должно загружаться';
exception when insufficient_privilege then null;
end $$;
do $$
begin
  insert into storage.objects (bucket_id, name, owner) values
    ('place-photos', 'bbbbbbbb-6666-4666-8666-666666666666/extra-1.jpg', '00000000-0000-4000-8000-0000000000b3');
  raise exception 'нельзя загрузить фото от чужого имени';
exception when insufficient_privilege then null;
end $$;
-- Чужое дополнительное фото в свою карточку не привязать: файл должен принадлежать вызвавшему.
select pg_temp.act_as('00000000-0000-4000-8000-0000000000b3');
insert into storage.objects (bucket_id, name, owner) values
  ('place-photos', 'bbbbbbbb-6767-4676-8676-676767676767/extra-1.jpg', '00000000-0000-4000-8000-0000000000b3');
select pg_temp.act_as('00000000-0000-4000-8000-0000000000b1');
insert into storage.objects (bucket_id, name, owner) values
  ('place-photos', 'bbbbbbbb-6767-4676-8676-676767676767/facade.jpg', '00000000-0000-4000-8000-0000000000b1');
do $$
begin
  perform public.submit_mapper_place(
    'bbbbbbbb-6767-4676-8676-676767676767', 'X', 'food', 43, 41,
    'bbbbbbbb-6767-4676-8676-676767676767/facade.jpg', 'green', p_extra_photos => 1);
  raise exception 'чужое дополнительное фото не должно привязаться';
exception when foreign_key_violation then null;
end $$;

-- 6. Уборка за собой: непривязанное дополнительное фото волонтёр удаляет, привязанное нет.
do $$
declare n integer;
begin
  delete from storage.objects where name = 'bbbbbbbb-5555-4555-8555-555555555555/extra-1.jpg';
  get diagnostics n = row_count;
  assert n = 1, 'непривязанное дополнительное фото удаляется автором';
  delete from storage.objects where name = 'bbbbbbbb-1111-4111-8111-111111111111/extra-1.jpg';
  get diagnostics n = row_count;
  assert n = 0, 'привязанное к карточке фото автор не удаляет';
end $$;

-- 7. Координатор: сборщик загружает дополнительные фото по общей политике.
select pg_temp.act_as('00000000-0000-4000-8000-0000000000b2');
insert into storage.objects (bucket_id, name, owner) values
  ('place-photos', 'bbbbbbbb-7777-4777-8777-777777777777/facade.jpg',  '00000000-0000-4000-8000-0000000000b2'),
  ('place-photos', 'bbbbbbbb-7777-4777-8777-777777777777/extra-1.jpg', '00000000-0000-4000-8000-0000000000b2');
do $$
declare r public.places;
begin
  r := public.submit_mapper_place(
    'bbbbbbbb-7777-4777-8777-777777777777', 'Офис АИС', 'government', 43, 41,
    'bbbbbbbb-7777-4777-8777-777777777777/facade.jpg', 'green',
    p_address => 'Сухум, улица Лакоба, 22', p_address_source => 'person', p_extra_photos => 1);
  assert r.source = 'operator', 'источник для координатора — operator';
  assert r.address = 'Сухум, улица Лакоба, 22', 'адрес координатора сохранён';
  assert (select count(*) from public.photos where place_id = r.id and kind = 'extra') = 1, 'дополнительное фото координатора привязано';
end $$;

rollback;
