-- Путь картографа: навигация у входа, ступени и двери внутри, поручни в туалете.
--
-- Зачем (Алхас, 30.11 и 1.12.2026): разделы экрана «Новый объект» —
-- «3 вход (… навигация) / 5 в здании (ступени + дверные проёмы / лифт /
-- туалет)», и у туалета важно, есть ли поручни и широка ли дверь: при узкой
-- двери туалет недоступен, какие бы ни были поручни. Парковка перенесена во «Вход»
-- только на экране, в базе она остаётся прежним параметром.
--
-- Что меняется: submit_mapper_place получает параметр p_more jsonb (по
-- умолчанию null) с ответами «да / нет»: navigation, inside_steps,
-- inside_doors_wide, toilet_grab_bars, toilet_door_wide. Ответы ложатся в details.mapper рядом
-- с hand_wash и elevator. Колонки таблиц, политики и Storage не меняются.
-- Прежние вызовы (12, 23 и 27 параметров) работают: у нового параметра
-- значение по умолчанию.
--
-- Откат: supabase/rollback/2026-12-01_mapper_more_answers_down.sql.
-- Проверка: supabase/tests/mapper_more_answers.sql.

drop function public.submit_mapper_place(
  uuid, text, text, double precision, double precision, text,
  text, integer, text, text, text, text,
  integer, integer, text, text,
  text, text, integer, text,
  text, text, text,
  text, text, text, integer
);

create function public.submit_mapper_place(
  p_place_id uuid,
  p_name text,
  p_category text,
  p_lat double precision,
  p_lng double precision,
  p_storage_path text,
  p_status text,
  p_steps_count integer default null,
  p_ramp_type text default 'none',
  p_subtype text default null,
  p_step_high text default 'unknown',
  p_door_wide text default 'unknown',
  -- Сантиметры. Откуда цифра: 'photo' (оценил помощник) или 'person'.
  p_step_height_cm integer default null,
  p_door_width_cm integer default null,
  p_step_height_source text default null,
  p_door_width_source text default null,
  -- Туалет: число загруженных фото (0–2) сервер сам переводит в пути.
  p_toilet text default 'unknown',
  p_toilet_accessible text default 'unknown',
  p_toilet_photos integer default 0,
  p_toilet_note text default null,
  -- Отметки «да / нет»; 'unknown' — человек пропустил.
  p_hand_wash text default 'unknown',
  p_accessible_parking text default 'unknown',
  p_elevator text default 'unknown',
  -- Замечание о входе своими словами (до 500 знаков).
  p_entrance_notes text default null,
  -- Адрес строкой (до 200 знаков). Откуда он: 'map' (подсказан по точке на
  -- карте, человек не правил) или 'person' (вписал или назвал человек).
  p_address text default null,
  p_address_source text default null,
  -- Дополнительные фото: число загруженных (0–4) сервер сам переводит в пути.
  p_extra_photos integer default 0,
  -- Ответы «да / нет» сверх прежних (1.12): ключи navigation, inside_steps,
  -- inside_doors_wide, toilet_grab_bars, toilet_door_wide. Пропущенный ответ не передаётся.
  p_more jsonb default null
) returns public.places
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid            uuid := auth.uid();
  v_expected_path  text := p_place_id::text || '/facade.jpg';
  v_toilet_paths   text[] := array[
    p_place_id::text || '/toilet.jpg',
    p_place_id::text || '/toilet-2.jpg'
  ];
  v_role           text;
  v_subtype        text := nullif(btrim(coalesce(p_subtype, '')), '');
  v_toilet_note    text := nullif(btrim(coalesce(p_toilet_note, '')), '');
  v_entrance_notes text := nullif(btrim(coalesce(p_entrance_notes, '')), '');
  -- Адрес одной строкой: переносы и двойные пробелы схлопываются.
  v_address        text := nullif(btrim(pg_catalog.regexp_replace(coalesce(p_address, ''), '\s+', ' ', 'g')), '');
  -- Цифра главнее прежнего ответа «да / нет»: границы 5 см и 80 см.
  v_step_high      text := case
    when p_step_height_cm is null then p_step_high
    when p_step_height_cm > 5 then 'yes'
    else 'no'
  end;
  v_door_wide      text := case
    when p_door_width_cm is null then p_door_wide
    when p_door_width_cm >= 80 then 'yes'
    else 'no'
  end;
  v_measure        jsonb;
  v_more           jsonb := coalesce(p_more, '{}'::jsonb);
  v_key            text;
  v_path           text;
  v_inserted       public.places%rowtype;
begin
  -- M.1 Только вошедший пользователь.
  if v_uid is null then
    raise exception 'submit_mapper_place: authentication required'
      using errcode = '42501';
  end if;

  -- M.2 Профиль есть и не заблокирован.
  select p.role into v_role
  from public.profiles p
  where p.id = v_uid;

  if v_role is null then
    raise exception 'submit_mapper_place: profile not found'
      using errcode = '42501';
  end if;
  if v_role not in ('public_user', 'tester', 'operator', 'coordinator', 'admin', 'owner') then
    raise exception 'submit_mapper_place: caller is not allowed to submit'
      using errcode = '42501';
  end if;

  -- M.3 Название.
  if p_name is null or btrim(p_name) = '' then
    raise exception 'submit_mapper_place: name is required'
      using errcode = '23502';
  end if;

  -- M.4 Действующая категория.
  if not exists (
    select 1 from public.categories c
    where c.slug = p_category and c.is_active = true
  ) then
    raise exception 'submit_mapper_place: inactive or unknown category'
      using errcode = '23503';
  end if;

  -- M.5 Конечные координаты в допустимых границах.
  if p_lat is null or p_lng is null
     or p_lat::text in ('NaN', 'Infinity', '-Infinity')
     or p_lng::text in ('NaN', 'Infinity', '-Infinity')
     or p_lat < -90 or p_lat > 90
     or p_lng < -180 or p_lng > 180 then
    raise exception 'submit_mapper_place: invalid coordinates'
      using errcode = '22P02';
  end if;

  -- M.6 Путь фасада выводится из place_id.
  if coalesce(p_storage_path, '') <> v_expected_path then
    raise exception 'submit_mapper_place: storage_path must equal {place_id}/facade.jpg'
      using errcode = '22P02';
  end if;

  -- M.7 Данные карточки: оценку ставит человек у входа, серой она не бывает.
  if p_status is null or p_status not in ('green', 'yellow', 'red') then
    raise exception 'submit_mapper_place: invalid card: status must be green, yellow or red'
      using errcode = '22P02';
  end if;
  if p_steps_count is not null and (p_steps_count < 0 or p_steps_count > 99) then
    raise exception 'submit_mapper_place: invalid card: steps_count out of range'
      using errcode = '22P02';
  end if;
  if p_ramp_type is null
     or p_ramp_type not in ('none', 'permanent', 'portable_on_request', 'portable_available', 'lift') then
    raise exception 'submit_mapper_place: invalid card: unknown ramp_type'
      using errcode = '22P02';
  end if;
  if p_step_high is null or p_step_high not in ('yes', 'no', 'unknown')
     or p_door_wide is null or p_door_wide not in ('yes', 'no', 'unknown') then
    raise exception 'submit_mapper_place: invalid card: answers must be yes, no or unknown'
      using errcode = '22P02';
  end if;
  if v_subtype is not null and char_length(v_subtype) > 80 then
    raise exception 'submit_mapper_place: invalid card: subtype is too long'
      using errcode = '22P02';
  end if;

  -- M.7a Сантиметры: высота одной ступени и ширина дверного проёма.
  if p_step_height_cm is not null and (p_step_height_cm < 0 or p_step_height_cm > 100) then
    raise exception 'submit_mapper_place: invalid card: step_height_cm out of range'
      using errcode = '22P02';
  end if;
  if p_door_width_cm is not null and (p_door_width_cm < 30 or p_door_width_cm > 500) then
    raise exception 'submit_mapper_place: invalid card: door_width_cm out of range'
      using errcode = '22P02';
  end if;
  if (p_step_height_source is not null and p_step_height_source not in ('photo', 'person'))
     or (p_door_width_source is not null and p_door_width_source not in ('photo', 'person')) then
    raise exception 'submit_mapper_place: invalid card: measure source must be photo or person'
      using errcode = '22P02';
  end if;

  -- M.7b Туалет и отметки.
  if p_toilet is null or p_toilet not in ('yes', 'no', 'unknown')
     or p_toilet_accessible is null
     or p_toilet_accessible not in ('yes', 'no', 'partial', 'unknown') then
    raise exception 'submit_mapper_place: invalid card: unknown toilet answer'
      using errcode = '22P02';
  end if;
  if p_toilet_photos is null or p_toilet_photos < 0 or p_toilet_photos > 2 then
    raise exception 'submit_mapper_place: invalid card: toilet_photos must be 0, 1 or 2'
      using errcode = '22P02';
  end if;
  if p_toilet_photos > 0 and p_toilet <> 'yes' then
    raise exception 'submit_mapper_place: invalid card: toilet photos need toilet = yes'
      using errcode = '22P02';
  end if;
  if v_toilet_note is not null and char_length(v_toilet_note) > 500 then
    raise exception 'submit_mapper_place: invalid card: toilet_note is too long'
      using errcode = '22P02';
  end if;
  if p_hand_wash is null or p_hand_wash not in ('yes', 'no', 'unknown')
     or p_accessible_parking is null or p_accessible_parking not in ('yes', 'no', 'unknown')
     or p_elevator is null or p_elevator not in ('yes', 'no', 'unknown') then
    raise exception 'submit_mapper_place: invalid card: answers must be yes, no or unknown'
      using errcode = '22P02';
  end if;

  -- M.7c Замечание о входе, адрес, дополнительные фото.
  if v_entrance_notes is not null and char_length(v_entrance_notes) > 500 then
    raise exception 'submit_mapper_place: invalid card: entrance_notes is too long'
      using errcode = '22P02';
  end if;
  if v_address is not null and char_length(v_address) > 200 then
    raise exception 'submit_mapper_place: invalid card: address is too long'
      using errcode = '22P02';
  end if;
  if p_address_source is not null and p_address_source not in ('map', 'person') then
    raise exception 'submit_mapper_place: invalid card: address source must be map or person'
      using errcode = '22P02';
  end if;
  if p_extra_photos is null or p_extra_photos < 0 or p_extra_photos > 4 then
    raise exception 'submit_mapper_place: invalid card: extra_photos must be from 0 to 4'
      using errcode = '22P02';
  end if;

  -- M.7d Ответы сверх прежних: только известные ключи, только «да» или «нет».
  if pg_catalog.jsonb_typeof(v_more) <> 'object' then
    raise exception 'submit_mapper_place: invalid card: more must be an object'
      using errcode = '22P02';
  end if;
  for v_key in select pg_catalog.jsonb_object_keys(v_more) loop
    if v_key not in ('navigation', 'inside_steps', 'inside_doors_wide', 'toilet_grab_bars', 'toilet_door_wide') then
      raise exception 'submit_mapper_place: invalid card: unknown answer %', v_key
        using errcode = '22P02';
    end if;
    if pg_catalog.jsonb_typeof(v_more -> v_key) <> 'string'
       or (v_more ->> v_key) not in ('yes', 'no') then
      raise exception 'submit_mapper_place: invalid card: answers must be yes or no'
        using errcode = '22P02';
    end if;
  end loop;
  if (v_more ? 'toilet_grab_bars' or v_more ? 'toilet_door_wide') and p_toilet <> 'yes' then
    raise exception 'submit_mapper_place: invalid card: toilet answers need toilet = yes'
      using errcode = '22P02';
  end if;

  -- Та же блокировка, что в submit_public_place: уборка осиротевших фасадов
  -- не должна пересечься с подачей по этому же пути.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_expected_path, 0)
  );

  -- M.8 Идентификатор места свободен.
  if exists (select 1 from public.places pl where pl.id = p_place_id) then
    raise exception 'submit_mapper_place: place_id already used'
      using errcode = '23505';
  end if;

  -- M.9 Путь фасада ещё не привязан к другому фото.
  if exists (select 1 from public.photos ph where ph.storage_path = v_expected_path) then
    raise exception 'submit_mapper_place: facade already indexed'
      using errcode = '23505';
  end if;

  -- M.10 Файл фасада существует и принадлежит вызвавшему.
  if not exists (
    select 1 from storage.objects so
    where so.bucket_id = 'place-photos'
      and so.name = v_expected_path
      and so.owner = v_uid
  ) then
    raise exception 'submit_mapper_place: owned facade object not found'
      using errcode = '23503';
  end if;

  -- M.10a Заявленные фото туалета существуют и принадлежат вызвавшему.
  for i in 1..p_toilet_photos loop
    v_path := v_toilet_paths[i];
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_path, 0));
    if not exists (
      select 1 from storage.objects so
      where so.bucket_id = 'place-photos'
        and so.name = v_path
        and so.owner = v_uid
    ) then
      raise exception 'submit_mapper_place: owned toilet object not found'
        using errcode = '23503';
    end if;
  end loop;

  -- M.10b Заявленные дополнительные фото существуют и принадлежат вызвавшему.
  for i in 1..p_extra_photos loop
    v_path := p_place_id::text || '/extra-' || i::text || '.jpg';
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_path, 0));
    if not exists (
      select 1 from storage.objects so
      where so.bucket_id = 'place-photos'
        and so.name = v_path
        and so.owner = v_uid
    ) then
      raise exception 'submit_mapper_place: owned extra object not found'
        using errcode = '23503';
    end if;
  end loop;

  -- Замер картографа всегда предварительный; окончательным его делает аудитор.
  if p_step_height_cm is not null or p_door_width_cm is not null then
    v_measure := pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
      'state', 'preliminary',
      'step_height_source', case when p_step_height_cm is null then null
                                 else coalesce(p_step_height_source, 'person') end,
      'door_width_source', case when p_door_width_cm is null then null
                                else coalesce(p_door_width_source, 'person') end
    ));
  end if;

  -- M.11 Место и фото одной транзакцией.
  insert into public.places (
    id, name, category, lat, lng,
    status, steps_count, step_height_cm, ramp_type, door_width_cm,
    entrance_notes, address,
    toilet_exists, toilet_accessible,
    moderation_status, source, created_by, inspected_at, details
  )
  values (
    p_place_id,
    btrim(p_name),
    p_category,
    p_lat,
    p_lng,
    p_status,
    p_steps_count,
    p_step_height_cm,
    p_ramp_type,
    p_door_width_cm,
    v_entrance_notes,
    v_address,
    p_toilet,
    case when p_toilet = 'yes' then p_toilet_accessible else 'unknown' end,
    'pending',
    case when v_role = 'public_user' then 'public' else 'operator' end,
    v_uid,
    current_date,
    pg_catalog.jsonb_build_object(
      'schema_version', 1,
      'mapper', pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
        'subtype', v_subtype,
        'step_high', v_step_high,
        'door_wide', v_door_wide,
        'measure', v_measure,
        'address_source', case when v_address is null then null
                               else coalesce(p_address_source, 'person') end,
        'toilet_note', v_toilet_note,
        'hand_wash', nullif(p_hand_wash, 'unknown'),
        'accessible_parking', nullif(p_accessible_parking, 'unknown'),
        'elevator', nullif(p_elevator, 'unknown')
      )) || v_more
    )
  );

  insert into public.photos (place_id, storage_path, kind, uploaded_by)
  values (p_place_id, v_expected_path, 'facade', v_uid);

  for i in 1..p_toilet_photos loop
    insert into public.photos (place_id, storage_path, kind, uploaded_by)
    values (p_place_id, v_toilet_paths[i], 'toilet', v_uid);
  end loop;

  for i in 1..p_extra_photos loop
    insert into public.photos (place_id, storage_path, kind, uploaded_by)
    values (p_place_id, p_place_id::text || '/extra-' || i::text || '.jpg', 'extra', v_uid);
  end loop;

  select * into v_inserted from public.places where id = p_place_id;
  return v_inserted;
end;
$$;

alter function public.submit_mapper_place(
  uuid, text, text, double precision, double precision, text,
  text, integer, text, text, text, text,
  integer, integer, text, text,
  text, text, integer, text,
  text, text, text,
  text, text, text, integer,
  jsonb
) owner to postgres;
revoke execute on function public.submit_mapper_place(
  uuid, text, text, double precision, double precision, text,
  text, integer, text, text, text, text,
  integer, integer, text, text,
  text, text, integer, text,
  text, text, text,
  text, text, text, integer,
  jsonb
) from public, anon;
grant execute on function public.submit_mapper_place(
  uuid, text, text, double precision, double precision, text,
  text, integer, text, text, text, text,
  integer, integer, text, text,
  text, text, integer, text,
  text, text, text,
  text, text, text, integer,
  jsonb
) to authenticated;

comment on function public.submit_mapper_place(
  uuid, text, text, double precision, double precision, text,
  text, integer, text, text, text, text,
  integer, integer, text, text,
  text, text, integer, text,
  text, text, text,
  text, text, text, integer,
  jsonb
) is
  'Путь картографа: атомарная подача полной карточки на проверку. Кроме оценки, ступеней и пандуса принимает высоту ступени и ширину двери в сантиметрах (замер предварительный, источник photo или person), ответы о туалете с числом загруженных фото (0–2), отметки (можно помыть руки, парковка для людей с инвалидностью, лифт между этажами), замечание о входе, адрес с источником (map или person), число дополнительных фото (0–4) и ответы p_more (navigation, inside_steps, inside_doors_wide, toilet_grab_bars, toilet_door_wide: yes или no). Сервер сам ставит moderation_status=pending, source, created_by, inspected_at и собирает details. SECURITY DEFINER, search_path=''''. Execute только authenticated.';

notify pgrst, 'reload schema';
