import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SubmitPlaceError } from '../../services/submit-place';
import type { SubmitMapperPlaceInput } from '../../services/submit-mapper-place';
import { MapperFlow } from './MapperFlow';
import type { AssistantEyes } from './eyes';
import type { HeardAnswer, VoiceIO } from './voiceSpeech';

// ПРОБА 7.12: голосовой режим «по шагам» на настоящем экране «Новый объект».

vi.mock('../map/MapLibreMap', () => ({
  MapLibreMap: () => <div data-testid="map" />,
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

/** Голос по сценарию: фразы копятся в `spoken`, ответ человека даёт тест. Остановка завершает запись тишиной. */
function scriptedVoice() {
  const spoken: string[] = [];
  let heard: ((answer: HeardAnswer) => void) | null = null;
  const endListening = () => {
    const done = heard;
    heard = null;
    done?.({ text: null, denied: false });
  };
  const voice = {
    canSpeak: true,
    canHear: true,
    speak: vi.fn(async (text: string) => {
      spoken.push(text);
    }),
    listen: vi.fn(() => {
      endListening();
      return new Promise<HeardAnswer>((resolve) => {
        heard = resolve;
      });
    }),
    stop: vi.fn(endListening),
    prime: vi.fn(),
  } satisfies VoiceIO;
  return {
    voice,
    spoken,
    listening: () => heard != null,
    async say(text: string) {
      await waitFor(() => expect(heard).not.toBeNull());
      const done = heard!;
      heard = null;
      await act(async () => {
        done({ text, denied: false });
      });
    },
  };
}

type Scripted = ReturnType<typeof scriptedVoice>;
type User = ReturnType<typeof userEvent.setup>;

function setup(v: Scripted, submit = vi.fn().mockResolvedValue({ placeId: 'p1', storagePath: 'p1/facade.jpg', place: {} })) {
  const onSaved = vi.fn();
  render(
    <MapperFlow
      theme="light"
      getCenter={() => ({ lat: 43, lng: 41 })}
      eyes={eyes}
      submit={submit}
      voice={v.voice}
      onClose={vi.fn()}
      onSaved={onSaved}
      onOpenDay={vi.fn()}
      onAnother={vi.fn()}
    />,
  );
  return { submit, onSaved };
}

const asked = (text: string) => screen.findByText(text, { selector: '.vg-ask' });
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
const sheet = () => screen.queryByRole('region', { name: 'Помощник ведёт голосом' });
const camera = () => document.querySelector('input[capture]') as HTMLInputElement;
const companion = () => document.querySelector('.nf-companion') as HTMLElement;
const field = (label: RegExp) => screen.getByLabelText(label) as HTMLInputElement;

/** Фото снято, помощник прочёл вход: две ступени, пандуса нет. */
async function takePhoto(user: User) {
  await user.upload(camera(), photo);
  await waitFor(() => expect(within(screen.getByRole('group', { name: 'Ступени' })).getByText('2')).toBeTruthy());
}

/** Вся анкета голосом до итоговой карточки. */
async function fillByVoice(user: User, v: Scripted) {
  await takePhoto(user);
  await user.click(button('Заполнить голосом по шагам'));
  await asked('Что это за место?');
  await v.say('это аптека');
  await asked('Как называется место?');
  await v.say('Здоровье');
  await asked('По снимку: 2 ступени. Верно?');
  await v.say('да');
  await asked('Высота ступени, см?');
  await v.say('пятнадцать');
  await asked('Ширина двери, см?');
  await v.say('девяносто');
  await asked('По снимку: пандуса нет. Верно?');
  await v.say('да');
  await asked('Проверьте вход. Всё верно?');
  await v.say('да');
  await asked('Что мешает внутри здания?');
  await v.say('ступени внутри');
  await asked('Есть ли туалет для посетителей?');
  await v.say('нет');
  await asked('Отправить на проверку?');
}

/** Карточка без снимков: их сравниваем отдельно. */
function withoutPhotos(input: SubmitMapperPlaceInput) {
  const rest: Record<string, unknown> = { ...input };
  delete rest.photo;
  delete rest.extraPhotos;
  delete rest.toiletPhotos;
  return rest;
}

describe('MapperFlow: голосовой режим «по шагам» (проба 7.12)', () => {
  afterEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  it('кнопка «Заполнить голосом по шагам» включает режим: голос готовится в нажатии, нижняя кнопка и строка помощника уходят', async () => {
    const user = userEvent.setup();
    const v = scriptedVoice();
    setup(v);

    expect(sheet()).toBeNull();
    expect(button(/Всё верно, отправить/)).toBeTruthy();
    expect(companion().hidden).toBe(false);
    expect(v.voice.prime).not.toHaveBeenCalled();

    await user.click(button('Заполнить голосом по шагам'));

    // iPhone разрешает голос только из нажатия: `prime` зовётся в нём же.
    expect(v.voice.prime).toHaveBeenCalledTimes(1);
    expect(sheet()).not.toBeNull();
    expect(screen.queryByRole('button', { name: /Всё верно, отправить/ })).toBeNull();
    expect(companion().hidden).toBe(true);
    expect(screen.queryByRole('button', { name: 'Заполнить голосом по шагам' })).toBeNull();

    // Фото ещё нет: первым делом помощник просит снять вход той же камерой.
    await asked('Сфотографируйте вход целиком');
    expect(v.spoken).toEqual(['Сфотографируйте вход целиком. Кнопка камеры на экране.']);
    const open = vi.spyOn(camera(), 'click');
    await user.click(within(sheet()!).getByRole('button', { name: 'Камера' }));
    expect(open).toHaveBeenCalledTimes(1);

    // Снимок сделан: вопросы пошли, прочитанное по фото спрашивается «верно?».
    await user.upload(camera(), photo);
    await asked('Что это за место?');
    await v.say('аптека');
    await asked('Как называется место?');
    await v.say('пропустить');
    await asked('По снимку: 2 ступени. Верно?');
  });

  it('ответы голосом ложатся в поля анкеты, «отправить» уходит обычной отправкой', async () => {
    const user = userEvent.setup();
    const v = scriptedVoice();
    const { submit, onSaved } = setup(v);

    await takePhoto(user);
    await user.click(button('Заполнить голосом по шагам'));
    await asked('Что это за место?');
    await v.say('это аптека');
    await asked('Как называется место?');
    await v.say('Здоровье');

    await asked('По снимку: 2 ступени. Верно?');
    expect(field(/Название/).value).toBe('Здоровье');
    await v.say('да');
    await asked('Высота ступени, см?');
    await v.say('пятнадцать');
    await asked('Ширина двери, см?');
    expect(field(/Высота ступени, см/).value).toBe('15');
    await v.say('девяносто');
    await asked('По снимку: пандуса нет. Верно?');
    expect(field(/Ширина двери, см/).value).toBe('90');
    await v.say('да');

    // Карточка входа читает метку из самой анкеты.
    await asked('Проверьте вход. Всё верно?');
    expect(v.spoken.at(-1)).toBe(
      'Пандуса нет. Проверьте вход: 2 ступени, высота 15 сантиметров, дверь 90 сантиметров, пандуса нет. Метка: недоступно. Верно?',
    );
    await v.say('да');
    await asked('Что мешает внутри здания?');
    await v.say('ступени внутри');
    await asked('Есть ли туалет для посетителей?');
    const barriers = within(screen.getByRole('group', { name: 'Что мешает в здании' }));
    expect(barriers.getByRole('button', { name: 'Ступени внутри' }).getAttribute('aria-pressed')).toBe('true');
    expect(barriers.getByRole('button', { name: 'Двери уже 75 см' }).getAttribute('aria-pressed')).toBe('false');
    await v.say('нет');

    await asked('Отправить на проверку?');
    expect(submit).not.toHaveBeenCalled();
    await v.say('отправить');

    await screen.findByText(/на проверке/);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0][0]).toMatchObject({
      name: 'Здоровье',
      category: 'health',
      subtype: 'Аптека',
      lat: 43.0033,
      lng: 41.0237,
      status: 'red',
      stepsCount: 2,
      rampType: 'none',
      stepHeightCm: 15,
      doorWidthCm: 90,
      stepHigh: 'yes',
      doorWide: 'yes',
      // Названное голосом — замер от человека, не «по фото».
      stepHeightSource: 'person',
      doorWidthSource: 'person',
      insideSteps: 'yes',
      insideDoorsWide: 'unknown',
      elevator: 'unknown',
      toilet: 'no',
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
    // Об отправке помощник говорит вслух и уходит с экрана.
    await waitFor(() => expect(v.spoken).toContain('Отправлено на проверку.'));
    expect(sheet()).toBeNull();
    // Лист закрывается раньше этой фразы: остановка голоса её не обрывает.
    const told = v.voice.speak.mock.calls.findIndex(([text]) => text === 'Отправлено на проверку.');
    expect(v.voice.stop.mock.invocationCallOrder.at(-1)!).toBeLessThan(v.voice.speak.mock.invocationCallOrder[told]);
  });

  it('«Заполню сам» возвращает обычную анкету: записанное голосом остаётся, отправляет нижняя кнопка', async () => {
    const user = userEvent.setup();
    const v = scriptedVoice();
    const { submit } = setup(v);

    await takePhoto(user);
    await user.click(button('Заполнить голосом по шагам'));
    await asked('Что это за место?');
    await v.say('это аптека');
    await asked('Как называется место?');
    await v.say('Здоровье');
    await asked('По снимку: 2 ступени. Верно?');
    await waitFor(() => expect(v.listening()).toBe(true));

    await user.click(button('Заполню сам'));

    expect(sheet()).toBeNull();
    // Помощник замолкает и перестаёт слушать.
    expect(v.voice.stop).toHaveBeenCalled();
    expect(v.listening()).toBe(false);
    expect(companion().hidden).toBe(false);
    expect(button('Заполнить голосом по шагам')).toBeTruthy();
    expect(field(/Название/).value).toBe('Здоровье');

    await user.click(button(/Всё верно, отправить/));
    await screen.findByText(/на проверке/);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0][0]).toMatchObject({
      name: 'Здоровье',
      category: 'health',
      subtype: 'Аптека',
      stepsCount: 2,
      rampType: 'none',
    });
    // Режим закрыт: об отправке голосом не сообщаем.
    expect(v.spoken).not.toContain('Отправлено на проверку.');
  });

  it('итоговое «Отправить» в режиме шлёт ту же карточку, что нижняя кнопка анкеты', async () => {
    const user = userEvent.setup();

    const guided = scriptedVoice();
    const first = setup(guided);
    await fillByVoice(user, guided);
    await user.click(button('Отправить'));
    await screen.findByText(/на проверке/);
    const byGuide = first.submit.mock.calls[0][0] as SubmitMapperPlaceInput;
    cleanup();
    window.localStorage.clear();

    const manual = scriptedVoice();
    const second = setup(manual);
    await fillByVoice(user, manual);
    await user.click(button('Заполню сам'));
    await user.click(button(/Всё верно, отправить/));
    await screen.findByText(/на проверке/);
    const byButton = second.submit.mock.calls[0][0] as SubmitMapperPlaceInput;

    expect(first.submit).toHaveBeenCalledTimes(1);
    expect(second.submit).toHaveBeenCalledTimes(1);
    expect(withoutPhotos(byGuide)).toEqual(withoutPhotos(byButton));
    expect((byGuide.photo as File).name).toBe('entrance.jpg');
    expect((byButton.photo as File).name).toBe('entrance.jpg');
  });

  it('отказ сервера в режиме: причина на карточке и вслух, «Повторить» отправляет ещё раз', async () => {
    const user = userEvent.setup();
    const v = scriptedVoice();
    const submit = vi
      .fn()
      .mockRejectedValueOnce(new SubmitPlaceError('server_not_ready', 'no rpc', 'PGRST202'))
      .mockResolvedValueOnce({ placeId: 'p1', storagePath: 'p1/facade.jpg', place: {} });
    const { onSaved } = setup(v, submit);
    await fillByVoice(user, v);

    await v.say('отправить');

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Сервер пока не принимает объекты');
    await waitFor(() => expect(v.spoken.at(-1)).toMatch(/^Не получилось отправить\. Сервер пока не принимает объекты/));
    // Карточка осталась, успеха нет.
    expect(sheet()).not.toBeNull();
    expect(onSaved).not.toHaveBeenCalled();

    await user.click(button('Повторить'));
    await screen.findByText(/на проверке/);
    expect(submit).toHaveBeenCalledTimes(2);
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('без категории голосовое «отправить» спрашивает место, а не молчит', async () => {
    const user = userEvent.setup();
    const v = scriptedVoice();
    const { submit } = setup(v);

    await takePhoto(user);
    await user.click(button('Заполнить голосом по шагам'));
    for (const question of [
      'Что это за место?',
      'Как называется место?',
      'По снимку: 2 ступени. Верно?',
      'Высота ступени, см?',
      'Ширина двери, см?',
      'По снимку: пандуса нет. Верно?',
    ]) {
      await asked(question);
      await v.say('дальше');
    }
    await asked('Проверьте вход. Всё верно?');
    await v.say('да');
    await asked('Что мешает внутри здания?');
    await v.say('ничего');
    await asked('Есть ли туалет для посетителей?');
    await v.say('дальше');
    await asked('Отправить на проверку?');

    await v.say('отправить');
    await asked('Что это за место?');
    expect(submit).not.toHaveBeenCalled();
    await v.say('кафе');
    await asked('Отправить на проверку?');
    await v.say('да');

    await screen.findByText(/на проверке/);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0][0]).toMatchObject({ category: 'food', stepsCount: 2, rampType: 'none' });
  });
});
