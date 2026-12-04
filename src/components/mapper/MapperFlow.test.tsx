import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MapperOutbox } from '../../services/mapper-outbox';
import { SubmitPlaceError } from '../../services/submit-place';
import type { SubmitMapperPlaceInput, SubmitMapperPlaceResult } from '../../services/submit-mapper-place';
import type { askAssistantV1, AssistantV1Response, fetchLiveToken } from '../../services/assistantApi';
import type { LiveHandlers, startLive } from '../../services/geminiLive';
import type { AddressGuess, LatLng } from '../../services/placeAddress';
import { MapperFlow } from './MapperFlow';
import type { AssistantEyes } from './eyes';

// Карта подменена кнопкой: нажатие двигает пин, как если бы его перетащили.
vi.mock('../map/MapLibreMap', () => ({
  MapLibreMap: ({ dragMode }: { dragMode?: { onChange: (lat: number, lng: number) => void } }) => (
    <button type="button" data-testid="map" onClick={() => dragMode?.onChange(43.2964, 40.2582)} />
  ),
}));

// Адрес по точке без подмены читал бы файл плиток по сети.
vi.mock('../../services/placeAddress', () => ({
  guessAddress: vi.fn().mockResolvedValue(null),
}));

vi.mock('../../utils/location', () => ({
  getBrowserLocation: vi.fn().mockResolvedValue({ lat: 43.0033, lng: 41.0237 }),
}));

vi.mock('../../utils/photo', async (original) => ({
  ...(await original<typeof import('../../utils/photo')>()),
  prepareFacadePhoto: vi.fn(async (file: File) => file),
}));

// По снимку помощник называет только факты входа (решение 28.11).
const eyes: AssistantEyes = {
  look: async () => ({
    stepsVisible: 2,
    ramp: 'none',
    stepHeightCm: null,
    doorWidthCm: null,
    say: 'Вижу две ступени, пандуса нет.',
  }),
};

const photo = new File(['jpeg'], 'entrance.jpg', { type: 'image/jpeg' });

/** Снимок уходит копией в памяти (см. holdPhotoInMemory): байты, имя и тип те же. */
async function expectSamePhoto(sent: Blob) {
  expect(sent).not.toBe(photo);
  expect((sent as File).name).toBe('entrance.jpg');
  expect(sent.type).toBe('image/jpeg');
  expect(await sent.text()).toBe('jpeg');
}

function setup(
  submit: (input: SubmitMapperPlaceInput) => Promise<SubmitMapperPlaceResult>,
  keep: { ownerId?: string; outbox?: { add: Mock<MapperOutbox['add']> } } = {},
) {
  const onSaved = vi.fn();
  const view = render(
    <MapperFlow
      theme="light"
      getCenter={() => ({ lat: 43, lng: 41 })}
      eyes={eyes}
      submit={submit}
      ownerId={keep.ownerId}
      outbox={keep.outbox}
      onClose={vi.fn()}
      onSaved={onSaved}
      onOpenDay={vi.fn()}
      onAnother={vi.fn()}
    />,
  );
  return { onSaved, ...view };
}

/** Один экран: снимок сделан, помощник заполнил поля, кнопка отправки на месте. */
async function walkToLastStep(user: ReturnType<typeof userEvent.setup>) {
  await walkToData(user);
  return screen.findByRole('button', { name: /Всё верно, отправить/ });
}

/** Фото снято, помощник назвал факты входа; что это за место, человек ещё не выбрал. */
async function walkToPhoto(user: ReturnType<typeof userEvent.setup>) {
  const camera = document.querySelector('input[capture]') as HTMLInputElement;
  await user.upload(camera, photo);
  await waitFor(() => expect(within(screen.getByRole('group', { name: 'Ступени' })).getByText('2')).toBeTruthy());
}

/** Фото снято, человек выбрал категорию и тип и назвал место. */
async function walkToData(user: ReturnType<typeof userEvent.setup>) {
  await walkToPhoto(user);
  await user.click(within(screen.getByRole('group', { name: 'Категория' })).getByRole('button', { name: 'Здоровье' }));
  await user.click(within(screen.getByRole('group', { name: 'Тип объекта' })).getByRole('button', { name: 'Аптека' }));
  await user.type(screen.getByLabelText(/Название/), 'Аптека «Здоровье»');
}

const openComfort = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('button', { name: /Туалет и удобства/ }));

describe('MapperFlow: пять ячеек для фото', () => {
  afterEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  const shot = (name: string) => new File([name], `${name}.jpg`, { type: 'image/jpeg' });
  const camera = () => document.querySelector('input[capture]') as HTMLInputElement;
  const cells = () => within(screen.getByRole('group', { name: 'Фото' }));

  it('ячеек пять с первого экрана, пояснений к ним нет', () => {
    setup(vi.fn());

    expect(document.querySelectorAll('.nf-cell')).toHaveLength(5);
    expect(cells().getAllByRole('button')).toHaveLength(1);
    expect(cells().getByRole('button', { name: 'Добавить фото' })).toBeTruthy();
    expect(screen.queryByText(/Одного снимка достаточно/)).toBeNull();
    expect(screen.queryByText(/до 5|пять фото/i)).toBeNull();
  });

  it('снятое встаёт в ячейки по порядку, пятое последнее', async () => {
    const user = userEvent.setup();
    setup(vi.fn());

    await walkToPhoto(user);
    expect(cells().getByRole('button', { name: 'Фото входа, открыть' })).toBeTruthy();
    expect(cells().getByRole('button', { name: 'Добавить фото' })).toBeTruthy();
    expect(document.querySelectorAll('.nf-cell')).toHaveLength(5);

    await user.upload(camera(), shot('steps'));
    await cells().findByRole('button', { name: 'Фото 2, открыть' });
    // Из галереи можно взять сразу несколько: лишние сверх пяти не берутся.
    const gallery = document.querySelector('input[multiple]:not([capture])') as HTMLInputElement;
    await user.upload(gallery, [shot('door'), shot('ramp'), shot('hall'), shot('sixth')]);
    await cells().findByRole('button', { name: 'Фото 5, открыть' });

    expect(cells().queryByRole('button', { name: 'Добавить фото' })).toBeNull();
    expect(cells().getAllByRole('button')).toHaveLength(5);
    // Прежней подписи о том, что уйдёт одно фото, больше нет.
    expect(screen.queryByText(/уйдёт первое фото/)).toBeNull();
  });

  it('ячейка открывает фото на весь экран: листать, убрать, закрыть', async () => {
    const user = userEvent.setup();
    setup(vi.fn());

    await walkToPhoto(user);
    await user.upload(camera(), shot('steps'));
    await user.upload(camera(), shot('door'));
    await user.click(await cells().findByRole('button', { name: 'Фото 2, открыть' }));

    const viewer = within(screen.getByRole('dialog', { name: 'Просмотр фото' }));
    expect(viewer.getByText('2 из 3')).toBeTruthy();
    await user.click(viewer.getByRole('button', { name: 'Следующее фото' }));
    expect(viewer.getByText('3 из 3')).toBeTruthy();
    expect((viewer.getByRole('button', { name: 'Следующее фото' }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(viewer.getByRole('button', { name: 'Предыдущее фото' }));
    expect(viewer.getByText('2 из 3')).toBeTruthy();

    await user.click(viewer.getByRole('button', { name: /Убрать фото/ }));
    expect(viewer.getByText('2 из 2')).toBeTruthy();
    await user.click(viewer.getByRole('button', { name: 'Закрыть просмотр' }));

    expect(screen.queryByRole('dialog', { name: 'Просмотр фото' })).toBeNull();
    expect(cells().getAllByRole('button', { name: /открыть/ })).toHaveLength(2);
    expect(cells().getByRole('button', { name: 'Добавить фото' })).toBeTruthy();
  });

  it('убрано фото входа: отметки «по фото» снимаются, помощник читает следующее', async () => {
    const user = userEvent.setup();
    const look = vi
      .fn<AssistantEyes['look']>()
      .mockResolvedValueOnce({ stepsVisible: 2, ramp: 'none', stepHeightCm: 15, doorWidthCm: null, say: 'Вижу две ступени.' })
      .mockResolvedValueOnce({ stepsVisible: 1, ramp: 'permanent', stepHeightCm: null, doorWidthCm: 90, say: 'Вижу пандус.' });
    render(
      <MapperFlow
        theme="light"
        getCenter={() => ({ lat: 43, lng: 41 })}
        eyes={{ look }}
        submit={vi.fn()}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onOpenDay={vi.fn()}
        onAnother={vi.fn()}
      />,
    );

    await user.upload(camera(), photo);
    await waitFor(() => expect(within(screen.getByRole('group', { name: 'Ступени' })).getByText('2')).toBeTruthy());
    await user.upload(camera(), shot('ramp'));
    await user.click(await cells().findByRole('button', { name: 'Фото входа, открыть' }));
    await user.click(screen.getByRole('button', { name: /Убрать фото/ }));

    await waitFor(() => expect(within(screen.getByRole('group', { name: 'Ступени' })).getByText('1')).toBeTruthy());
    expect(look).toHaveBeenCalledTimes(2);
    expect((look.mock.calls[1][0] as File).name).toBe('ramp.jpg');
    expect((screen.getByLabelText(/Ширина двери, см/) as HTMLInputElement).value).toBe('90');
    await screen.findByText('Вижу пандус.');
  });

  it('убрано единственное фото: экран снова просит снять вход', async () => {
    const user = userEvent.setup();
    setup(vi.fn());

    await walkToPhoto(user);
    await user.click(cells().getByRole('button', { name: 'Фото входа, открыть' }));
    await user.click(screen.getByRole('button', { name: /Убрать фото/ }));

    expect(screen.queryByRole('dialog', { name: 'Просмотр фото' })).toBeNull();
    expect(screen.getByRole('button', { name: /Сфотографируйте вход/ })).toBeTruthy();
    expect(cells().getAllByRole('button')).toHaveLength(1);
  });

  it('все снятые фото уходят в карточку: первое как вход, остальные следом', async () => {
    const user = userEvent.setup();
    const submit = vi
      .fn()
      .mockResolvedValue({ placeId: 'p1', storagePath: 'p1/facade.jpg', place: {}, extraPhotosSaved: 2 });
    const { onSaved } = setup(submit);

    await walkToData(user);
    await user.upload(camera(), shot('steps'));
    await user.upload(camera(), shot('door'));
    await cells().findByRole('button', { name: 'Фото 3, открыть' });
    await user.click(screen.getByRole('button', { name: /Всё верно, отправить/ }));
    await screen.findByText(/на проверке/);

    const sent = submit.mock.calls[0][0] as SubmitMapperPlaceInput;
    await expectSamePhoto(sent.photo);
    expect(sent.extraPhotos).toHaveLength(2);
    expect(await sent.extraPhotos![0].text()).toBe('steps');
    expect(await sent.extraPhotos![1].text()).toBe('door');
    expect(screen.queryByText(/Не сохранилось/)).toBeNull();
    // В счёте дня столько фото, сколько легло в карточку.
    expect(onSaved.mock.calls[0][0].at(-1).photos).toBe(3);
  });

  it('дополнительные фото сервер не взял: об этом сказано одной строкой', async () => {
    const user = userEvent.setup();
    const submit = vi
      .fn()
      .mockResolvedValue({ placeId: 'p1', storagePath: 'p1/facade.jpg', place: {}, extraPhotosSaved: 0 });
    const { onSaved } = setup(submit);

    await walkToData(user);
    await user.upload(camera(), shot('steps'));
    await user.upload(camera(), shot('door'));
    await cells().findByRole('button', { name: 'Фото 3, открыть' });
    await user.click(screen.getByRole('button', { name: /Всё верно, отправить/ }));
    await screen.findByText(/на проверке/);

    expect(screen.getByText('Не сохранилось: дополнительные фото (2). Карточка ушла без этого.')).toBeTruthy();
    expect(onSaved.mock.calls[0][0].at(-1).photos).toBe(1);
  });
});

describe('MapperFlow: отправка на проверку', () => {
  afterEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  it('одна кнопка отправляет на сервер всё, что собрал картограф', async () => {
    const user = userEvent.setup();
    const submit = vi.fn().mockResolvedValue({ placeId: 'p1', storagePath: 'p1/facade.jpg', place: {} });
    const { onSaved } = setup(submit);

    await user.click(await walkToLastStep(user));

    await screen.findByText(/на проверке/);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0][0]).toMatchObject({
      name: 'Аптека «Здоровье»',
      category: 'health',
      lat: 43.0033,
      lng: 41.0237,
      status: 'red',
      stepsCount: 2,
      rampType: 'none',
      subtype: 'Аптека',
      stepHigh: 'unknown',
      doorWide: 'unknown',
      stepHeightCm: null,
      doorWidthCm: null,
      toilet: 'unknown',
      toiletPhotos: [],
      handWash: 'unknown',
      accessibleParking: 'unknown',
      elevator: 'unknown',
    });
    await expectSamePhoto(submit.mock.calls[0][0].photo);
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('сантиметры вводятся цифрой и уходят как предварительный замер от человека', async () => {
    const user = userEvent.setup();
    const submit = vi.fn().mockResolvedValue({ placeId: 'p1', storagePath: 'p1/facade.jpg', place: {}, toiletPhotosSaved: 0 });
    setup(submit);

    await walkToData(user);
    expect(screen.getByText('предварительно')).toBeTruthy();
    // Прежних вопросов «выше 5 см» и «шире 80 см» больше нет.
    expect(screen.queryByText(/Ступень выше 5 см/)).toBeNull();
    expect(screen.queryByText(/Дверь шире 80 см/)).toBeNull();
    await user.type(screen.getByLabelText(/Высота ступени, см/), '12');
    await user.type(screen.getByLabelText(/Ширина двери, см/), '85');
    await user.click(await screen.findByRole('button', { name: /Всё верно, отправить/ }));

    await screen.findByText(/на проверке/);
    expect(submit.mock.calls[0][0]).toMatchObject({
      stepHeightCm: 12,
      doorWidthCm: 85,
      stepHeightSource: 'person',
      doorWidthSource: 'person',
      stepHigh: 'yes',
      doorWide: 'yes',
    });
  });

  it('число вне допустимого не уходит на сервер', async () => {
    const user = userEvent.setup();
    const submit = vi.fn().mockResolvedValue({ placeId: 'p1', storagePath: 'p1/facade.jpg', place: {}, toiletPhotosSaved: 0 });
    setup(submit);

    await walkToData(user);
    const door = screen.getByLabelText(/Ширина двери, см/);
    await user.type(door, '9');
    expect(door.getAttribute('aria-invalid')).toBe('true');
    await user.click(await screen.findByRole('button', { name: /Всё верно, отправить/ }));

    await screen.findByText(/на проверке/);
    expect(submit.mock.calls[0][0]).toMatchObject({ doorWidthCm: null, doorWide: 'unknown' });
  });

  it('в поле «Пандус» есть подъёмник', async () => {
    const user = userEvent.setup();
    setup(vi.fn());
    await walkToData(user);
    const ramp = screen.getAllByRole('combobox')[0] as HTMLSelectElement;
    expect([...ramp.options].map((o) => o.textContent)).toContain('Подъёмник');
  });

  it('блок «Туалет и удобства»: туалет с фото и описанием, отметки одним нажатием', async () => {
    const user = userEvent.setup();
    const submit = vi.fn().mockResolvedValue({ placeId: 'p1', storagePath: 'p1/facade.jpg', place: {}, toiletPhotosSaved: 1 });
    setup(submit);

    await walkToData(user);

    // Блок свёрнут, пока человек сам его не раскрыл.
    expect(screen.queryByRole('group', { name: 'Туалет' })).toBeNull();
    expect(screen.queryByText(/Шаг \d из/)).toBeNull();
    await openComfort(user);
    // Пока туалет не отмечен, фото и описание не спрашиваем, а доступность видна сразу.
    expect(screen.queryByLabelText(/Описание/)).toBeNull();
    expect(screen.getByRole('group', { name: 'Доступен на коляске' })).toBeTruthy();
    await user.click(within(screen.getByRole('group', { name: 'Туалет' })).getByRole('button', { name: 'Есть' }));
    await user.click(
      within(screen.getByRole('group', { name: 'Доступен на коляске' })).getByRole('button', { name: 'Частично' }),
    );
    const toiletInput = document.querySelectorAll('input[type="file"]')[2] as HTMLInputElement;
    await user.upload(toiletInput, new File(['wc'], 'wc.jpg', { type: 'image/jpeg' }));
    await screen.findByAltText('Фото туалета 1');
    await user.type(screen.getByLabelText(/Описание/), 'Узкая дверь');
    await user.click(within(screen.getByRole('group', { name: 'Можно помыть руки' })).getByRole('button', { name: 'Да' }));
    // Парковка стоит во входе (Алхас, 1.12), навигация там же; ступени и двери — в здании.
    const yes = (name: string, answer = 'Да') =>
      user.click(within(screen.getByRole('group', { name })).getByRole('button', { name: answer }));
    await yes('Парковка для людей с инвалидностью', 'Нет');
    await yes('Навигация');
    await yes('Поручни', 'Нет');
    // В здании отмечаем только то, что мешает (Алхас, 4.12): пар «Да / Нет» нет.
    expect(screen.queryByRole('group', { name: 'Двери внутри от 80 см' })).toBeNull();
    const barriers = within(screen.getByRole('group', { name: 'Что мешает в здании' }));
    await user.click(barriers.getByRole('button', { name: 'Двери уже 75 см' }));
    // Ступени отметили и сняли отметку, лифт не трогали: ответа нет.
    await user.click(barriers.getByRole('button', { name: 'Ступени внутри' }));
    await user.click(barriers.getByRole('button', { name: 'Ступени внутри' }));
    await user.click(await screen.findByRole('button', { name: /Всё верно, отправить/ }));
    await screen.findByText(/на проверке/);

    const sent = submit.mock.calls[0][0] as SubmitMapperPlaceInput;
    expect(sent).toMatchObject({
      toilet: 'yes',
      toiletAccessible: 'partial',
      toiletNote: 'Узкая дверь',
      handWash: 'yes',
      accessibleParking: 'no',
      elevator: 'unknown',
      navigation: 'yes',
      insideSteps: 'unknown',
      insideDoorsWide: 'no',
      toiletGrabBars: 'no',
    });
    expect(sent.toiletPhotos).toHaveLength(1);
    expect(await sent.toiletPhotos![0].text()).toBe('wc');
    expect(screen.queryByText(/Не сохранилось/)).toBeNull();
  });

  it('фото туалета сервер не взял: об этом сказано на экране', async () => {
    const user = userEvent.setup();
    const submit = vi.fn().mockResolvedValue({ placeId: 'p1', storagePath: 'p1/facade.jpg', place: {}, toiletPhotosSaved: 0 });
    setup(submit);

    await walkToData(user);
    await openComfort(user);
    await user.click(within(screen.getByRole('group', { name: 'Туалет' })).getByRole('button', { name: 'Есть' }));
    const toiletInput = document.querySelectorAll('input[type="file"]')[2] as HTMLInputElement;
    await user.upload(toiletInput, new File(['wc'], 'wc.jpg', { type: 'image/jpeg' }));
    await screen.findByAltText('Фото туалета 1');
    await user.click(await screen.findByRole('button', { name: /Всё верно, отправить/ }));

    await screen.findByText(/на проверке/);
    expect(screen.getByText('Не сохранилось: фото туалета. Карточка ушла без этого.')).toBeTruthy();
  });

  it('помощник описывает фото туалета, если человек ещё ничего не написал', async () => {
    const user = userEvent.setup();
    const describing: AssistantEyes = {
      ...eyes,
      describeToilet: async () => ({ note: 'Широкая дверь, есть поручни', accessible: 'yes', handWash: 'yes' }),
    };
    render(
      <MapperFlow
        theme="light"
        getCenter={() => ({ lat: 43, lng: 41 })}
        eyes={describing}
        submit={vi.fn()}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onOpenDay={vi.fn()}
        onAnother={vi.fn()}
      />,
    );
    await walkToData(user);
    await openComfort(user);
    await user.click(within(screen.getByRole('group', { name: 'Туалет' })).getByRole('button', { name: 'Есть' }));
    const toiletInput = document.querySelectorAll('input[type="file"]')[2] as HTMLInputElement;
    await user.upload(toiletInput, new File(['wc'], 'wc.jpg', { type: 'image/jpeg' }));
    await waitFor(() =>
      expect((screen.getByLabelText(/Описание/) as HTMLTextAreaElement).value).toBe('Широкая дверь, есть поручни'),
    );
    // Доступность и раковину помощник тоже ставит по фото, с отметкой.
    const access = within(screen.getByRole('group', { name: 'Доступен на коляске' }));
    expect(access.getByRole('button', { name: 'Да' }).getAttribute('aria-pressed')).toBe('true');
    expect(within(screen.getByRole('group', { name: 'Можно помыть руки' })).getByRole('button', { name: 'Да' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getAllByText('по фото').length).toBeGreaterThanOrEqual(3);
    // Человек ответил сам: отметка «по фото» с этого ответа уходит.
    const before = screen.getAllByText('по фото').length;
    await user.click(access.getByRole('button', { name: 'Частично' }));
    expect(screen.getAllByText('по фото').length).toBe(before - 1);
  });

  it('отказ сервера: причина на экране, успеха нет, можно повторить', async () => {
    const user = userEvent.setup();
    const submit = vi
      .fn()
      .mockRejectedValueOnce(new SubmitPlaceError('server_not_ready', 'no rpc', 'PGRST202'))
      .mockResolvedValueOnce({ placeId: 'p1', storagePath: 'p1/facade.jpg', place: {} });
    const { onSaved } = setup(submit);

    await user.click(await walkToLastStep(user));

    expect((await screen.findByRole('alert')).textContent).toContain('Сервер пока не принимает объекты');
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.queryByText(/— на проверке/)).toBeNull();

    await user.click(screen.getByRole('button', { name: /Повторить отправку/ }));
    await screen.findByText(/— на проверке/);
    expect(submit).toHaveBeenCalledTimes(2);
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('сервер не ответил: объект остаётся на устройстве и ждёт отправки', async () => {
    const user = userEvent.setup();
    const submit = vi.fn().mockRejectedValue(new SubmitPlaceError('unknown', 'Failed to fetch'));
    const add = vi.fn<MapperOutbox['add']>().mockResolvedValue({} as never);
    const { onSaved } = setup(submit, { ownerId: 'u1', outbox: { add } });

    await user.click(await walkToLastStep(user));

    await screen.findByText(/— сохранён на устройстве/);
    expect(screen.getByText(/Сервер не ответил/)).toBeTruthy();
    expect(add).toHaveBeenCalledTimes(1);
    expect(add.mock.calls[0][0]).toBe('u1');
    expect(add.mock.calls[0][1]).toMatchObject({ name: 'Аптека «Здоровье»', status: 'red' });
    await expectSamePhoto(add.mock.calls[0][1].photo);
    expect(add.mock.calls[0][2]).toBe('unknown');
    // Кармы и записи «Сегодня» нет: сервер объект ещё не видел.
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.queryByText(/кармы/)).toBeNull();
  });

  it('сервер ещё не принимает: объект ждёт на устройстве, причина названа', async () => {
    const user = userEvent.setup();
    const submit = vi.fn().mockRejectedValue(new SubmitPlaceError('server_not_ready', 'no rpc', 'PGRST202'));
    const add = vi.fn<MapperOutbox['add']>().mockResolvedValue({} as never);
    setup(submit, { ownerId: 'u1', outbox: { add } });

    await user.click(await walkToLastStep(user));

    await screen.findByText(/— сохранён на устройстве/);
    expect(screen.getByText(/Сервер пока не принимает объекты/)).toBeTruthy();
    expect(add.mock.calls[0][2]).toBe('server_not_ready');
  });

  it('связь есть, но фото не дошло: экран не говорит «нет связи»', async () => {
    const user = userEvent.setup();
    const submit = vi.fn().mockRejectedValue(new SubmitPlaceError('missing_photo', 'upload failed'));
    const add = vi.fn<MapperOutbox['add']>().mockResolvedValue({} as never);
    setup(submit, { ownerId: 'u1', outbox: { add } });

    await user.click(await walkToLastStep(user));

    await screen.findByText(/— сохранён на устройстве/);
    expect(screen.getByText(/Фото не дошло до сервера/)).toBeTruthy();
    expect(screen.queryByText(/Нет связи/)).toBeNull();
    expect(add.mock.calls[0][2]).toBe('missing_photo');
  });

  it('отказ по существу на устройство не откладывается: причина на экране', async () => {
    const user = userEvent.setup();
    const submit = vi.fn().mockRejectedValue(new SubmitPlaceError('card_invalid', 'invalid card', '22P02'));
    const add = vi.fn<MapperOutbox['add']>();
    setup(submit, { ownerId: 'u1', outbox: { add } });

    await user.click(await walkToLastStep(user));

    expect((await screen.findByRole('alert')).textContent).toContain('Сервер не принял данные входа');
    expect(add).not.toHaveBeenCalled();
  });

  it('хранилище устройства недоступно: остаётся отказ с повтором', async () => {
    const user = userEvent.setup();
    const submit = vi.fn().mockRejectedValue(new SubmitPlaceError('unknown', 'Failed to fetch'));
    const add = vi.fn<MapperOutbox['add']>().mockRejectedValue(new Error('IndexedDB is blocked'));
    setup(submit, { ownerId: 'u1', outbox: { add } });

    await user.click(await walkToLastStep(user));

    expect((await screen.findByRole('alert')).textContent).toContain('Не удалось отправить');
    expect(screen.getByRole('button', { name: /Повторить отправку/ })).toBeTruthy();
  });
  it('неудачный кадр не блокирует: помощник говорит строкой, после выбора категории карточка уходит', async () => {
    const user = userEvent.setup();
    const submit = vi.fn().mockResolvedValue({ placeId: 'p1', storagePath: 'p1/facade.jpg', place: {} });
    const blind: AssistantEyes = { look: async () => ({ stepsVisible: null, ramp: null, stepHeightCm: null, doorWidthCm: null }) };
    render(
      <MapperFlow
        theme="light"
        getCenter={() => ({ lat: 43, lng: 41 })}
        eyes={blind}
        submit={submit}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onOpenDay={vi.fn()}
        onAnother={vi.fn()}
      />,
    );
    await user.upload(document.querySelector('input[capture]') as HTMLInputElement, photo);
    await screen.findByText(/По снимку вход не разобрать/);
    const send = screen.getByRole('button', { name: /Всё верно, отправить/ });
    expect((send as HTMLButtonElement).disabled).toBe(false);

    // Без категории сервер карточку не примет: помощник просит выбрать, отказа нет.
    await user.click(send);
    expect(submit).not.toHaveBeenCalled();
    expect(screen.getByText('Выберите, что это за место, и карточка уйдёт.')).toBeTruthy();
    expect(screen.getByText('Без этого карточка не уйдёт.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Еда и напитки' }));
    await user.click(screen.getByRole('button', { name: /Всё верно, отправить/ }));

    await screen.findByText(/на проверке/);
    // Названия нет: карточка уходит под именем категории.
    expect(submit.mock.calls[0][0]).toMatchObject({ name: 'Еда и напитки', category: 'food' });
  });

  it('помощник не ответил на снимок: анкета остаётся рабочей, человек заполняет сам', async () => {
    const user = userEvent.setup();
    const submit = vi.fn().mockResolvedValue({ placeId: 'p1', storagePath: 'p1/facade.jpg', place: {} });
    const broken: AssistantEyes = { look: async () => Promise.reject(new Error('down')) };
    render(
      <MapperFlow
        theme="light"
        getCenter={() => ({ lat: 43, lng: 41 })}
        eyes={broken}
        submit={submit}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onOpenDay={vi.fn()}
        onAnother={vi.fn()}
      />,
    );
    await user.upload(document.querySelector('input[capture]') as HTMLInputElement, photo);
    await screen.findByText(/Не получилось разобрать снимок/);
    await user.click(screen.getByRole('button', { name: 'Магазины' }));
    await user.click(screen.getByRole('button', { name: /Всё верно, отправить/ }));
    await screen.findByText(/на проверке/);
    expect(submit.mock.calls[0][0]).toMatchObject({ category: 'shops', stepsCount: null });
  });

  it('под снимком первым стоит выбор «что это за место»: по фото помощник его не угадывает', async () => {
    const user = userEvent.setup();
    setup(vi.fn());
    await walkToPhoto(user);

    // Помощник сам сказал, что увидел, в своей строке.
    expect(screen.getByText('Вижу две ступени, пандуса нет.')).toBeTruthy();
    expect(screen.getByText('Выберите, что это за место')).toBeTruthy();
    const cats = within(screen.getByRole('group', { name: 'Категория' }));
    expect(cats.getAllByRole('button')).toHaveLength(11);
    expect((screen.getByLabelText(/Название/) as HTMLInputElement).value).toBe('');

    // Один тап выбирает категорию: список сворачивается, раскрываются типы.
    await user.click(cats.getByRole('button', { name: 'Здоровье' }));
    expect(screen.queryByRole('group', { name: 'Категория' })).toBeNull();
    expect(within(screen.getByRole('group', { name: 'Тип объекта' })).getByRole('button', { name: 'Аптека' })).toBeTruthy();

    // Категорию можно сменить: тип при этом сбрасывается.
    await user.click(within(screen.getByRole('group', { name: 'Тип объекта' })).getByRole('button', { name: 'Аптека' }));
    await user.click(screen.getByRole('button', { name: /Категория: Здоровье/ }));
    await user.click(within(screen.getByRole('group', { name: 'Категория' })).getByRole('button', { name: 'Еда и напитки' }));
    expect(screen.queryByRole('button', { name: 'Аптека' })).toBeNull();
    expect(within(screen.getByRole('group', { name: 'Тип объекта' })).getByRole('button', { name: 'Кафе' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('выбранное человеком, пока помощник смотрит снимок, ответ помощника не затирает', async () => {
    const user = userEvent.setup();
    let answer: (draft: Awaited<ReturnType<AssistantEyes['look']>>) => void = () => undefined;
    const slow: AssistantEyes = { look: () => new Promise((resolve) => (answer = resolve)) };
    const submit = vi.fn().mockResolvedValue({ placeId: 'p1', storagePath: 'p1/facade.jpg', place: {} });
    render(
      <MapperFlow
        theme="light"
        getCenter={() => ({ lat: 43, lng: 41 })}
        eyes={slow}
        submit={submit}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onOpenDay={vi.fn()}
        onAnother={vi.fn()}
      />,
    );
    await user.upload(document.querySelector('input[capture]') as HTMLInputElement, photo);
    await screen.findByText('Смотрю снимок…');
    await user.click(screen.getByRole('button', { name: 'Магазины' }));
    await user.click(within(screen.getByRole('group', { name: 'Ступени' })).getByRole('button', { name: 'Больше' }));

    answer({ stepsVisible: 4, ramp: 'none', stepHeightCm: 15, doorWidthCm: 90, say: 'Вижу четыре ступени.' });
    await screen.findByText('Вижу четыре ступени.');
    // Ступени человек поставил сам, остальное помощник дописал.
    expect(within(screen.getByRole('group', { name: 'Ступени' })).getByText('1')).toBeTruthy();
    expect((screen.getByLabelText(/Ширина двери, см/) as HTMLInputElement).value).toBe('90');
    expect(screen.getByRole('button', { name: /Категория: Магазины/ })).toBeTruthy();
  });

  it('замечание о входе: помощник записывает по снимку, человек правит, в карточку уходит итог', async () => {
    const user = userEvent.setup();
    const submit = vi.fn().mockResolvedValue({ placeId: 'p1', storagePath: 'p1/facade.jpg', place: {}, entranceNoteSaved: true });
    const noting: AssistantEyes = {
      look: async () => ({ stepsVisible: 1, ramp: 'none', stepHeightCm: 4, doorWidthCm: null, notes: ['справа труба у порога'] }),
    };
    render(
      <MapperFlow
        theme="light"
        getCenter={() => ({ lat: 43, lng: 41 })}
        eyes={noting}
        submit={submit}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onOpenDay={vi.fn()}
        onAnother={vi.fn()}
      />,
    );
    await user.upload(document.querySelector('input[capture]') as HTMLInputElement, photo);
    const note = (await screen.findByLabelText(/Замечание о входе/)) as HTMLTextAreaElement;
    await waitFor(() => expect(note.value).toBe('справа труба у порога.'));
    await user.type(note, ' Звонок слева.');
    await user.click(screen.getByRole('button', { name: 'Магазины' }));
    await user.click(screen.getByRole('button', { name: /Всё верно, отправить/ }));
    await screen.findByText(/на проверке/);
    expect(submit.mock.calls[0][0]).toMatchObject({ entranceNote: 'справа труба у порога. Звонок слева.' });
    expect(screen.queryByText(/Не сохранилось/)).toBeNull();
  });

  it('замечание о входе сервер не взял: об этом сказано на экране', async () => {
    const user = userEvent.setup();
    const submit = vi.fn().mockResolvedValue({ placeId: 'p1', storagePath: 'p1/facade.jpg', place: {}, entranceNoteSaved: false });
    setup(submit);
    await walkToData(user);
    await user.type(screen.getByLabelText(/Замечание о входе/), 'Крутой подъём к двери');
    await user.click(screen.getByRole('button', { name: /Всё верно, отправить/ }));
    await screen.findByText(/на проверке/);
    expect(screen.getByText('Не сохранилось: замечание о входе. Карточка ушла без этого.')).toBeTruthy();
  });

  it('цвет метки идёт за данными входа, пока человек не выбрал сам', async () => {
    const user = userEvent.setup();
    const submit = vi.fn().mockResolvedValue({ placeId: 'p1', storagePath: 'p1/facade.jpg', place: {} });
    setup(submit);
    await walkToData(user);

    const lights = within(screen.getByRole('group', { name: 'Доступность' }));
    expect(lights.getByRole('button', { name: 'Недоступно' }).getAttribute('aria-pressed')).toBe('true');
    // Ступеней нет: предложение меняется само.
    const steps = within(screen.getByRole('group', { name: 'Ступени' }));
    await user.click(steps.getByRole('button', { name: 'Меньше' }));
    await user.click(steps.getByRole('button', { name: 'Меньше' }));
    expect(lights.getByRole('button', { name: 'Недоступно' }).getAttribute('aria-pressed')).toBe('false');

    // Человек выбрал сам: дальше держим его выбор.
    await user.click(lights.getByRole('button', { name: 'Частично' }));
    await user.click(steps.getByRole('button', { name: 'Больше' }));
    await user.click(screen.getByRole('button', { name: /Всё верно, отправить/ }));
    await screen.findByText(/на проверке/);
    expect(submit.mock.calls[0][0]).toMatchObject({ status: 'yellow', stepsCount: 1 });
  });
});

type Ask = typeof askAssistantV1;

const fill = (field: string, value: string | number) => ({ field, value, kind: 'fill' as const, source: 'message' as const });
const said = (say: string, proposals: AssistantV1Response['proposals'] = [], notes: string[] = []): AssistantV1Response => ({
  v: 1,
  status: proposals.length > 0 ? 'ok' : 'unclear',
  say,
  proposals,
  notes,
  next: null,
});

describe('MapperFlow: адрес', () => {
  afterEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  const guess = (text: string): AddressGuess => ({ text, locality: text.split(', ')[0], street: null, house: null });
  const address = () => screen.getByLabelText(/Адрес/) as HTMLInputElement;

  function setupAddress(
    found: (point: LatLng) => Promise<AddressGuess | null>,
    submit = vi.fn().mockResolvedValue({ placeId: 'p1', storagePath: 'p1/facade.jpg', place: {}, addressSaved: true }),
    ask?: typeof askAssistantV1,
  ) {
    render(
      <MapperFlow
        theme="light"
        getCenter={() => ({ lat: 43, lng: 41 })}
        eyes={eyes}
        submit={submit}
        ask={ask}
        guessAddress={found}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onOpenDay={vi.fn()}
        onAnother={vi.fn()}
      />,
    );
    return { submit };
  }

  it('поле стоит под названием, карта предлагает адрес по точке с пометкой', async () => {
    const user = userEvent.setup();
    const found = vi.fn(async () => guess('Сухум, улица Лакоба, 22'));
    const { submit } = setupAddress(found);

    await walkToData(user);
    await waitFor(() => expect(address().value).toBe('Сухум, улица Лакоба, 22'));
    expect(found).toHaveBeenCalledWith({ lat: 43.0033, lng: 41.0237 });
    expect(screen.getByText('по карте')).toBeTruthy();
    // Адрес стоит в той же карточке, сразу после названия.
    const card = screen.getByRole('region', { name: 'Что это' });
    const labels = Array.from(card.querySelectorAll('label')).map((label) => label.textContent?.trim());
    expect(labels).toEqual(['Название', 'Адрес по карте']);

    await user.click(screen.getByRole('button', { name: /Всё верно, отправить/ }));
    await screen.findByText(/на проверке/);
    expect(submit.mock.calls[0][0]).toMatchObject({ address: 'Сухум, улица Лакоба, 22', addressSource: 'map' });
    expect(screen.queryByText(/Не сохранилось/)).toBeNull();
  });

  it('человек написал свой адрес: пометка снята, пин его больше не меняет', async () => {
    const user = userEvent.setup();
    const found = vi.fn(async (point: LatLng) => guess(point.lat > 43.2 ? 'Гагра, улица Демерджипа' : 'Сухум, улица Гулиа'));
    const { submit } = setupAddress(found);

    await walkToData(user);
    await waitFor(() => expect(address().value).toBe('Сухум, улица Гулиа'));
    await user.clear(address());
    await user.type(address(), 'Сухум, Лакоба 22, вход со двора');
    expect(screen.queryByText('по карте')).toBeNull();

    await user.click(screen.getByTestId('map'));
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(address().value).toBe('Сухум, Лакоба 22, вход со двора');

    await user.click(screen.getByRole('button', { name: /Всё верно, отправить/ }));
    await screen.findByText(/на проверке/);
    expect(submit.mock.calls[0][0]).toMatchObject({
      address: 'Сухум, Лакоба 22, вход со двора',
      addressSource: 'person',
      lat: 43.2964,
      lng: 40.2582,
    });
  });

  it('пин сдвинут: предложенный адрес пересчитан; стёртый адрес карта предложит снова', async () => {
    const user = userEvent.setup();
    const found = vi.fn(async (point: LatLng) => guess(point.lat > 43.2 ? 'Гагра, улица Демерджипа' : 'Сухум, улица Гулиа'));
    setupAddress(found);

    await walkToData(user);
    await waitFor(() => expect(address().value).toBe('Сухум, улица Гулиа'));
    await user.click(screen.getByTestId('map'));
    await waitFor(() => expect(address().value).toBe('Гагра, улица Демерджипа'));
    expect(screen.getByText('по карте')).toBeTruthy();

    await user.clear(address());
    found.mockImplementation(async () => guess('Гагра, проспект Ардзинба'));
    await user.click(screen.getByTestId('map'));
    await waitFor(() => expect(address().value).toBe('Гагра, проспект Ардзинба'));
  });

  it('карта адреса не знает: поле пустое, отправке это не мешает', async () => {
    const user = userEvent.setup();
    const { submit } = setupAddress(vi.fn(async () => null));

    await walkToData(user);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(address().value).toBe('');
    expect(screen.queryByText('по карте')).toBeNull();
    await user.click(screen.getByRole('button', { name: /Всё верно, отправить/ }));
    await screen.findByText(/на проверке/);
    expect(submit.mock.calls[0][0]).toMatchObject({ address: null, addressSource: null });
  });

  it('адрес, названный помощнику словами, встаёт в поле без пометки', async () => {
    const user = userEvent.setup();
    const ask = vi
      .fn<typeof askAssistantV1>()
      .mockResolvedValue(said('Записал адрес.', [fill('address', 'Сухум, проспект Леона, 9')]));
    setupAddress(vi.fn(async () => guess('Сухум, улица Гулиа')), undefined, ask);

    await walkToData(user);
    await waitFor(() => expect(address().value).toBe('Сухум, улица Гулиа'));
    await user.type(screen.getByLabelText('Помощник'), 'адрес проспект Леона 9{Enter}');
    await waitFor(() => expect(address().value).toBe('Сухум, проспект Леона, 9'));
    expect(screen.queryByText('по карте')).toBeNull();
    // Помощник видит адрес в анкете и не спрашивает его заново.
    expect(ask.mock.calls[0][0].form).toMatchObject({ address: 'Сухум, улица Гулиа' });
  });

  it('адрес сервер не взял: об этом сказано на экране', async () => {
    const user = userEvent.setup();
    const submit = vi.fn().mockResolvedValue({ placeId: 'p1', storagePath: 'p1/facade.jpg', place: {}, addressSaved: false });
    setupAddress(vi.fn(async () => guess('Сухум, улица Гулиа')), submit);

    await walkToData(user);
    await waitFor(() => expect(address().value).toBe('Сухум, улица Гулиа'));
    await user.click(screen.getByRole('button', { name: /Всё верно, отправить/ }));
    await screen.findByText(/на проверке/);
    expect(screen.getByText('Не сохранилось: адрес. Карточка ушла без этого.')).toBeTruthy();
  });
});

/** Экран с подменённым помощником: слова человека, разговор с камерой. */
function setupGuided(
  ask: Ask,
  live: { liveToken?: typeof fetchLiveToken; liveStart?: typeof startLive; canLive?: boolean } = {},
) {
  const submit = vi.fn().mockResolvedValue({ placeId: 'p1', storagePath: 'p1/facade.jpg', place: {}, toiletPhotosSaved: 0 });
  render(
    <MapperFlow
      theme="light"
      getCenter={() => ({ lat: 43, lng: 41 })}
      eyes={eyes}
      submit={submit}
      ask={ask}
      {...live}
      onClose={vi.fn()}
      onSaved={vi.fn()}
      onOpenDay={vi.fn()}
      onAnother={vi.fn()}
    />,
  );
  return { submit };
}

describe('MapperFlow: помощник в строке', () => {
  afterEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  it('строка помощника есть до снимка и после, отдельного окна нет', async () => {
    const user = userEvent.setup();
    setupGuided(vi.fn<Ask>());

    expect(screen.getByLabelText('Помощник')).toBeTruthy();
    await walkToData(user);
    expect(screen.getByLabelText('Помощник')).toBeTruthy();
    await openComfort(user);
    expect(screen.getByLabelText('Помощник')).toBeTruthy();
    // Обычному картографу разговор с камерой не показан.
    expect(screen.queryByRole('button', { name: 'Камера и голос' })).toBeNull();
  });

  it('названное словами ложится в поля и уходит как замер от человека', async () => {
    const user = userEvent.setup();
    const ask = vi
      .fn<Ask>()
      .mockResolvedValue(
        said('Записал: 3 ступени по 12 см, дверь 90 см.', [
          fill('steps', 3),
          fill('step_height_cm', 12),
          fill('door_width_cm', 90),
          fill('ramp', 'portable_available'),
        ]),
      );
    const { submit } = setupGuided(ask);

    await walkToData(user);
    await user.type(screen.getByLabelText('Помощник'), 'три ступени по 12, дверь 90, пандус приставной{Enter}');
    await screen.findByText('Записал: 3 ступени по 12 см, дверь 90 см.');

    // Помощник видит, что уже стоит в анкете, и помнит, что сказал о снимке.
    expect(ask.mock.calls[0][0]).toMatchObject({ app: 'map', event: 'message' });
    expect(ask.mock.calls[0][0].form).toMatchObject({ name: 'Аптека «Здоровье»', category: 'health', steps: 2 });
    expect(ask.mock.calls[0][0].history).toEqual([{ role: 'assistant', text: 'Вижу две ступени, пандуса нет.' }]);
    expect(within(screen.getByRole('group', { name: 'Ступени' })).getByText('3')).toBeTruthy();
    expect((screen.getByLabelText(/Высота ступени, см/) as HTMLInputElement).value).toBe('12');
    expect((screen.getByLabelText(/Ширина двери, см/) as HTMLInputElement).value).toBe('90');
    await user.click(await screen.findByRole('button', { name: /Всё верно, отправить/ }));
    await screen.findByText(/на проверке/);
    expect(submit.mock.calls[0][0]).toMatchObject({
      stepsCount: 3,
      rampType: 'portable_available',
      stepHeightCm: 12,
      doorWidthCm: 90,
      stepHeightSource: 'person',
      doorWidthSource: 'person',
    });
  });

  it('место можно назвать словами: категория, тип и название ложатся в анкету', async () => {
    const user = userEvent.setup();
    const ask = vi
      .fn<Ask>()
      .mockResolvedValue(
        said('Записал: аптека «Здоровье».', [fill('category', 'health'), fill('subtype', 'Аптека'), fill('name', 'Здоровье')]),
      );
    const { submit } = setupGuided(ask);

    await walkToPhoto(user);
    await user.type(screen.getByLabelText('Помощник'), 'это аптека Здоровье{Enter}');
    await screen.findByText('Записал: аптека «Здоровье».');

    expect(screen.getByRole('button', { name: /Категория: Здоровье/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Аптека', pressed: true })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /Всё верно, отправить/ }));
    await screen.findByText(/на проверке/);
    expect(submit.mock.calls[0][0]).toMatchObject({ name: 'Здоровье', category: 'health', subtype: 'Аптека' });
  });

  it('сказанное до снимка важнее того, что помощник прочтёт по фото', async () => {
    const user = userEvent.setup();
    const ask = vi.fn<Ask>().mockResolvedValue(said('Записал.', [fill('name', 'Кофейня у моря'), fill('steps', 5)]));
    setupGuided(ask);

    await user.type(screen.getByLabelText('Помощник'), 'это кофейня у моря, пять ступеней{Enter}');
    await screen.findByText('Записал.');

    const camera = document.querySelector('input[capture]') as HTMLInputElement;
    await user.upload(camera, photo);
    // По фото пришли пандус и слова помощника, а название и ступени остались со слов человека.
    await screen.findByText('Вижу две ступени, пандуса нет.');
    expect((screen.getByLabelText(/Название/) as HTMLInputElement).value).toBe('Кофейня у моря');
    expect(within(screen.getByRole('group', { name: 'Ступени' })).getByText('5')).toBeTruthy();
  });

  it('замечание со слов уходит в «Замечание о входе»', async () => {
    const user = userEvent.setup();
    const ask = vi.fn<Ask>().mockResolvedValue(said('Записал замечание.', [], ['справа труба у порога']));
    const { submit } = setupGuided(ask);

    await walkToData(user);
    await user.type(screen.getByLabelText('Помощник'), 'там справа труба у порога{Enter}');
    await screen.findByText('Записал замечание.');
    expect((screen.getByLabelText(/Замечание о входе/) as HTMLTextAreaElement).value).toBe('справа труба у порога.');
    await user.click(screen.getByRole('button', { name: /Всё верно, отправить/ }));
    await screen.findByText(/на проверке/);
    expect(submit.mock.calls[0][0]).toMatchObject({ entranceNote: 'справа труба у порога.' });
  });

  it('про туалет и удобства помощник заполняет блок и раскрывает его', async () => {
    const user = userEvent.setup();
    const ask = vi
      .fn<Ask>()
      .mockResolvedValue(
        said('Записал: туалет есть, на коляске частично.', [
          fill('toilet_accessible', 'partial'),
          fill('toilet_note', 'Поручней нет.'),
          fill('hand_wash', 'yes'),
        ]),
      );
    const { submit } = setupGuided(ask);

    await walkToData(user);
    await user.type(screen.getByLabelText('Помощник'), 'туалет есть, поручней нет, руки помыть можно{Enter}');
    await screen.findByText('Записал: туалет есть, на коляске частично.');

    expect((screen.getByLabelText(/Описание/) as HTMLTextAreaElement).value).toBe('Поручней нет.');
    await user.click(await screen.findByRole('button', { name: /Всё верно, отправить/ }));
    await screen.findByText(/на проверке/);
    expect(submit.mock.calls[0][0]).toMatchObject({
      toilet: 'yes',
      toiletAccessible: 'partial',
      toiletNote: 'Поручней нет.',
      handWash: 'yes',
    });
  });

  it('координатор говорит с помощником через камеру в этих же шагах, цифры ложатся в поля', async () => {
    const user = userEvent.setup();
    let handlers: LiveHandlers | null = null;
    const liveStart = vi.fn<typeof startLive>(async (_token, _model, _video, given) => {
      handlers = given;
      return { stop: vi.fn() };
    });
    const { submit } = setupGuided(vi.fn<Ask>(), {
      canLive: true,
      liveToken: vi.fn<typeof fetchLiveToken>().mockResolvedValue({ token: 'tok', model: 'm' }),
      liveStart,
    });

    await walkToData(user);
    await user.click(screen.getByRole('button', { name: 'Камера и голос' }));
    await waitFor(() => expect(liveStart).toHaveBeenCalled());
    await waitFor(() => expect(handlers).not.toBeNull());
    handlers!.onState('listening');
    handlers!.onMeasure({ steps: 1, stepHeightCm: 14, doorWidthCm: 92, note: null });
    await user.click(await screen.findByRole('button', { name: /Закончить/ }));

    // Человек на том же шаге, цифры из разговора стоят в полях с отметкой помощника.
    expect((screen.getByLabelText(/Высота ступени, см/) as HTMLInputElement).value).toBe('14');
    expect((screen.getByLabelText(/Ширина двери, см/) as HTMLInputElement).value).toBe('92');
    await user.click(await screen.findByRole('button', { name: /Всё верно, отправить/ }));
    await screen.findByText(/на проверке/);
    expect(submit.mock.calls[0][0]).toMatchObject({
      stepsCount: 1,
      stepHeightCm: 14,
      doorWidthCm: 92,
      stepHeightSource: 'photo',
      doorWidthSource: 'photo',
    });
  });
});
