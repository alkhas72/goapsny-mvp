import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { EMPTY_AMENITIES, EMPTY_FACTS, suggestStatus, type Amenities, type EntranceFacts } from './assistant';
import { VoiceGuide, type GuideForm, type GuideSection } from './VoiceGuide';
import type { HeardAnswer, VoiceIO } from './voiceSpeech';

/**
 * Голос по сценарию: фразы помощника копятся в `spoken`, ответ человека даёт
 * сам тест (`say`, `silence`, `deny`). Остановка ведёт себя как у настоящего
 * голоса: обрывает фразу и завершает запись тишиной.
 */
function scriptedVoice(options: { canSpeak?: boolean; canHear?: boolean; holdSpeech?: boolean } = {}) {
  const spoken: string[] = [];
  let heard: ((answer: HeardAnswer) => void) | null = null;
  let spoke: (() => void) | null = null;
  const endListening = () => {
    const done = heard;
    heard = null;
    done?.({ text: null, denied: false });
  };
  const voice = {
    canSpeak: options.canSpeak ?? true,
    canHear: options.canHear ?? true,
    speak: vi.fn((text: string) => {
      spoken.push(text);
      if (!options.holdSpeech) return Promise.resolve();
      return new Promise<void>((resolve) => {
        spoke = resolve;
      });
    }),
    listen: vi.fn(() => {
      endListening();
      return new Promise<HeardAnswer>((resolve) => {
        heard = resolve;
      });
    }),
    stop: vi.fn(() => {
      spoke?.();
      spoke = null;
      endListening();
    }),
    prime: vi.fn(),
  } satisfies VoiceIO;

  const answer = async (heardAnswer: HeardAnswer) => {
    await waitFor(() => expect(heard).not.toBeNull());
    const done = heard!;
    heard = null;
    await act(async () => {
      done(heardAnswer);
    });
  };

  return {
    voice,
    spoken,
    last: () => spoken.at(-1) ?? '',
    /** Микрофон включён и ждёт ответа. */
    listening: () => heard != null,
    say: (text: string) => answer({ text, denied: false }),
    silence: () => answer({ text: null, denied: false }),
    deny: () => answer({ text: null, denied: true }),
    /** Браузер принял вызов, но слушать не начал: так ведут себя встроенные браузеры. */
    unstarted: () => answer({ text: null, denied: false, started: false }),
  };
}

type Scripted = ReturnType<typeof scriptedVoice>;

const formOf = (
  facts: Partial<EntranceFacts> = {},
  over: Partial<Omit<GuideForm, 'facts' | 'amenities'>> & { amenities?: Partial<Amenities> } = {},
): GuideForm => ({
  hasPhoto: true,
  looking: false,
  aiFields: new Set(),
  address: '',
  status: null,
  statusReason: '',
  ...over,
  facts: { ...EMPTY_FACTS, ...facts },
  amenities: { ...EMPTY_AMENITIES, ...over.amenities },
});

/** Аптека с двумя ступенями: всё заполнено, по фото ничего не помечено. */
const PHARMACY: Partial<EntranceFacts> = {
  category: 'health',
  subtype: 'Аптека',
  name: 'Здоровье',
  steps: 2,
  stepHeightCm: 15,
  doorWidthCm: 90,
  ramp: 'none',
};

interface HarnessProps {
  voice: VoiceIO;
  start: GuideForm;
  sending?: boolean;
  sendError?: string | null;
  onForm: (form: GuideForm, change: Dispatch<SetStateAction<GuideForm>>) => void;
  onFacts: (patch: Partial<EntranceFacts>) => void;
  onAmenity: (patch: Partial<Amenities>) => void;
  onTakePhoto: () => void;
  onSection: (section: GuideSection) => void;
  onSend: () => void;
  onClose: () => void;
}

/** Анкета живёт над листом, как в MapperFlow: ответ меняет её, метка идёт за данными входа. */
function Harness({ voice, start, sending = false, sendError = null, onForm, onFacts, onAmenity, ...rest }: HarnessProps) {
  const [form, setForm] = useState(start);
  useEffect(() => onForm(form, setForm), [form, onForm]);
  const suggestion = suggestStatus(form.facts);
  return (
    <VoiceGuide
      voice={voice}
      form={{ ...form, status: form.hasPhoto ? suggestion.status : null, statusReason: suggestion.reason }}
      sending={sending}
      sendError={sendError}
      onFacts={(patch) => {
        onFacts(patch);
        setForm((current) => {
          // Ответ человека снимает пометку «по фото», как `set` в MapperFlow.
          const aiFields = new Set(current.aiFields);
          (Object.keys(patch) as (keyof EntranceFacts)[]).forEach((key) => aiFields.delete(key));
          return { ...current, facts: { ...current.facts, ...patch }, aiFields };
        });
      }}
      onAmenity={(patch) => {
        onAmenity(patch);
        setForm((current) => ({ ...current, amenities: { ...current.amenities, ...patch } }));
      }}
      {...rest}
    />
  );
}

function setup(v: Scripted, start: GuideForm = formOf()) {
  let latest = start;
  let change: Dispatch<SetStateAction<GuideForm>> = () => undefined;
  const props: HarnessProps = {
    voice: v.voice,
    start,
    onForm: (form, set) => {
      latest = form;
      change = set;
    },
    onFacts: vi.fn(),
    onAmenity: vi.fn(),
    onTakePhoto: vi.fn(),
    onSection: vi.fn(),
    onSend: vi.fn(),
    onClose: vi.fn(),
  };
  const view = render(<Harness {...props} />);
  return {
    ...props,
    /** Анкета, какой она стала после ответов. */
    form: () => latest,
    /** Анкета изменилась снаружи: снято фото, помощник дочитал снимок. */
    update: (next: (form: GuideForm) => GuideForm) => act(() => change(next)),
    redraw: (extra: { sending?: boolean; sendError?: string | null }) => view.rerender(<Harness {...props} {...extra} />),
  };
}

/** Вопрос, который сейчас на листе. */
const asked = (text: string) => screen.findByText(text, { selector: '.vg-ask' });
const hint = (text: string | RegExp) => screen.findByText(text, { selector: '.vg-hint' });
const chip = (group: string, name: string) =>
  within(screen.getByRole('group', { name: group })).getByRole('button', { name });
/** Строка карточки с карандашом. */
const row = (label: string) => screen.getByRole('button', { name: `${label}: изменить` });
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;

const ENTRANCE_QUESTIONS = [
  'Что это за место?',
  'Как называется место?',
  'Сколько ступеней у входа?',
  'Высота ступени, см?',
  'Ширина двери, см?',
  'Есть ли пандус?',
];

/** Анкета уже заполнена: «дальше» на каждом вопросе приводит к карточке входа. */
async function toEntranceCard(v: Scripted) {
  for (const question of ENTRANCE_QUESTIONS) {
    await asked(question);
    await v.say('дальше');
  }
  await asked('Проверьте вход. Всё верно?');
}

async function toFinalCard(v: Scripted) {
  await toEntranceCard(v);
  await v.say('да');
  await asked('Что мешает внутри здания?');
  await v.say('дальше');
  await asked('Есть ли туалет для посетителей?');
  await v.say('дальше');
  await asked('Отправить на проверку?');
}

describe('VoiceGuide: помощник ведёт голосом по шагам', () => {
  afterEach(cleanup);

  it('весь путь голосом: каждый ответ ложится в анкету, отправка одна', async () => {
    const v = scriptedVoice();
    const s = setup(v);

    await asked('Что это за место?');
    expect(v.spoken).toEqual(['Что это за место? Например: аптека, кафе, школа.']);
    await v.say('это аптека');
    await asked('Как называется место?');
    // Записанное подтверждается повтором в следующей фразе.
    expect(v.last()).toBe('Аптека. Как называется место? Если названия нет, скажите: пропустить.');
    await v.say('Здоровье');
    await asked('Сколько ступеней у входа?');
    expect(v.last()).toBe('«Здоровье». Сколько ступеней у входа? Если ступеней нет, скажите: нет.');
    await v.say('две');
    await asked('Высота ступени, см?');
    expect(v.last()).toMatch(/^2 ступени\. Какая высота ступени/);
    await v.say('пятнадцать');
    await asked('Ширина двери, см?');
    // На экране «15 см», вслух «15 сантиметров».
    expect(screen.getByText('Высота 15 см.')).toBeTruthy();
    expect(v.last()).toMatch(/^Высота 15 сантиметров\. Какая ширина двери/);
    await v.say('девяносто');
    await asked('Есть ли пандус?');
    await v.say('нет');

    await asked('Проверьте вход. Всё верно?');
    expect(v.last()).toBe(
      'Пандуса нет. Проверьте вход: 2 ступени, высота 15 сантиметров, дверь 90 сантиметров, пандуса нет. Метка: недоступно. Верно?',
    );
    expect(row('Ступени').textContent).toContain('2 ступени');
    expect(row('Высота ступени').textContent).toContain('15 см');
    expect(row('Ширина двери').textContent).toContain('90 см');
    expect(row('Пандус').textContent).toContain('нет');
    await v.say('да');

    await asked('Что мешает внутри здания?');
    expect(v.last()).toMatch(/^Вход записан\. Что мешает внутри здания/);
    await v.say('ничего');
    await asked('Есть ли туалет для посетителей?');
    expect(v.last()).toBe('Внутри ничего не мешает. Есть ли туалет для посетителей?');
    await v.say('есть');
    await asked('Заедет ли в туалет человек на коляске?');
    await v.say('частично');

    await asked('Отправить на проверку?');
    expect(v.last()).toBe('Записал. Готово. Аптека «Здоровье». Метка: недоступно. Отправить на проверку?');
    expect(row('Место').textContent).toContain('Аптека');
    expect(row('Название').textContent).toContain('Здоровье');
    expect(row('Туалет').textContent).toContain('есть, доступен частично');
    expect(s.onSend).not.toHaveBeenCalled();
    await v.say('отправить');

    expect(s.onSend).toHaveBeenCalledTimes(1);
    expect(s.form().facts).toEqual({
      category: 'health',
      subtype: 'Аптека',
      name: 'Здоровье',
      steps: 2,
      stepHeightCm: 15,
      doorWidthCm: 90,
      ramp: 'none',
    });
    expect(s.form().amenities).toMatchObject({
      toilet: 'yes',
      toiletAccessible: 'partial',
      insideSteps: 'unknown',
      insideDoorsWide: 'unknown',
      elevator: 'unknown',
    });
    // Экран над листом шёл за вопросами: место, вход, здание, в конце снова верх.
    const sections = (s.onSection as ReturnType<typeof vi.fn>).mock.calls.map(([section]) => section as GuideSection);
    expect(sections.filter((section, i) => section !== sections[i - 1])).toEqual(['place', 'entrance', 'inside', 'photo']);
    // После отправки помощник больше не слушает.
    expect(v.listening()).toBe(false);
  });

  it('прочитанное по фото спрашивается «верно?»: «да» оставляет, «нет» спрашивает заново, число записывается сразу', async () => {
    const v = scriptedVoice();
    const s = setup(
      v,
      formOf(
        { steps: 2, stepHeightCm: 15, doorWidthCm: 90, ramp: 'none' },
        { aiFields: new Set<keyof EntranceFacts>(['steps', 'stepHeightCm', 'doorWidthCm', 'ramp']) },
      ),
    );

    await asked('Что это за место?');
    await v.say('аптека');
    await asked('Как называется место?');
    await v.say('пропустить');

    await asked('По снимку: 2 ступени. Верно?');
    expect(v.last()).toBe('По снимку: 2 ступени. Верно? Или назовите число.');
    expect(chip('Ступени', 'Верно')).toBeTruthy();
    await v.say('да');

    await asked('По снимку высота ступени около 15 см. Верно?');
    expect(s.form().facts.steps).toBe(2);
    // Подтверждённое человеком больше не «по фото».
    expect(s.form().aiFields.has('steps')).toBe(false);
    await v.say('нет');

    await asked('Высота ступени, см?');
    expect(v.last()).toBe('Хорошо. Какая высота ступени в сантиметрах? Не мерили, скажите: пропустить.');
    expect(s.form().facts.stepHeightCm).toBeNull();
    await v.say('двенадцать');

    await asked('По снимку ширина двери около 90 см. Верно?');
    expect(v.last()).toBe(
      'Высота 12 сантиметров. По снимку ширина двери около 90 сантиметров. Верно? Или назовите свою.',
    );
    await v.say('восемьдесят пять');

    await asked('По снимку: пандуса нет. Верно?');
    expect(v.last()).toBe('Дверь 85 сантиметров. По снимку: пандуса нет. Верно?');
    await v.say('да');

    await asked('Проверьте вход. Всё верно?');
    expect(s.form().facts).toMatchObject({ steps: 2, stepHeightCm: 12, doorWidthCm: 85, ramp: 'none' });
    expect(s.form().aiFields.size).toBe(0);
    expect(s.onSend).not.toHaveBeenCalled();
  });

  it('молчание на «по снимку… верно?» ничего не подтверждает', async () => {
    const v = scriptedVoice();
    const s = setup(
      v,
      formOf({ ...PHARMACY }, { aiFields: new Set<keyof EntranceFacts>(['steps', 'ramp']) }),
    );
    await asked('Что это за место?');
    await v.say('дальше');
    await asked('Как называется место?');
    await v.say('дальше');
    await asked('По снимку: 2 ступени. Верно?');

    await v.silence();

    await hint(/Не услышал ответа/);
    await asked('По снимку: 2 ступени. Верно?');
    // Прочитанное остаётся «по фото»: человек его не подтверждал.
    expect(s.form().aiFields.has('steps')).toBe(true);
    expect(s.onFacts).not.toHaveBeenCalled();
    expect(v.listening()).toBe(false);
  });

  // ОШИБКА (VoiceGuide.tsx, onSaid, case 'name', строка 621; слова пропуска в voiceAnswers.ts, строка 59):
  // вопрос звучит «Если названия нет, скажите: пропустить», а короткий отказ записывается названием.
  // «Названия нет» и «без названия» понимаются, «нет», «нет названия», «никак» становятся именем места.
  it.each(['нет', 'нет названия', 'никак'])('«%s» на вопрос о названии названием не становится', async (word) => {
    const v = scriptedVoice();
    const s = setup(v, formOf({ category: 'health', subtype: 'Аптека' }));
    await asked('Что это за место?');
    await v.say('дальше');
    await asked('Как называется место?');

    await v.say(word);

    await asked('Сколько ступеней у входа?');
    expect(s.form().facts.name).toBe('');
  });

  it('ступеней нет: высоту не спрашиваем, прежняя высота снимается', async () => {
    const v = scriptedVoice();
    const s = setup(v, formOf({ ...PHARMACY }));

    await asked('Что это за место?');
    await v.say('дальше');
    await asked('Как называется место?');
    await v.say('дальше');
    await asked('Сколько ступеней у входа?');
    await v.say('нет');

    await asked('Ширина двери, см?');
    expect(v.last()).toMatch(/^Ступеней нет\. Какая ширина двери/);
    expect(s.form().facts).toMatchObject({ steps: 0, stepHeightCm: null });
  });

  it('вслух сантиметры склоняются: «2 сантиметра», «101 сантиметр»', async () => {
    const v = scriptedVoice();
    setup(v, formOf({ ...PHARMACY }));

    await asked('Что это за место?');
    await v.say('дальше');
    await asked('Как называется место?');
    await v.say('дальше');
    await asked('Сколько ступеней у входа?');
    await v.say('дальше');
    await asked('Высота ступени, см?');
    await v.say('два');
    await asked('Ширина двери, см?');
    expect(v.last()).toMatch(/^Высота 2 сантиметра\. /);
    await v.say('сто один');
    await asked('Есть ли пандус?');
    expect(v.last()).toMatch(/^Дверь 101 сантиметр\. /);
  });

  describe('карточка входа', () => {
    it('«высота двенадцать» правит на месте и оставляет на карточке', async () => {
      const v = scriptedVoice();
      const s = setup(v, formOf({ ...PHARMACY }));
      await toEntranceCard(v);

      await v.say('высота двенадцать');

      await screen.findByText('Исправил: высота ступени 12 см.');
      expect(v.last()).toMatch(
        /^Исправил: высота ступени 12 сантиметров\. Проверьте вход: 2 ступени, высота 12 сантиметров, дверь 90 сантиметров/,
      );
      await asked('Проверьте вход. Всё верно?');
      expect(row('Высота ступени').textContent).toContain('12 см');
      expect(s.form().facts.stepHeightCm).toBe(12);

      // Так же правятся дверь и ступени; карточка остаётся и снова слушает.
      await v.say('дверь сто');
      await screen.findByText('Исправил: дверь 100 см.');
      await v.say('три ступени');
      await screen.findByText('Исправил: 3 ступени.');
      await asked('Проверьте вход. Всё верно?');
      expect(s.form().facts).toMatchObject({ steps: 3, stepHeightCm: 12, doorWidthCm: 100 });
      expect(v.listening()).toBe(true);
    });

    it('«нет» спрашивает, что поправить; «дверь» ведёт к вопросу и возвращает к карточке', async () => {
      const v = scriptedVoice();
      const s = setup(v, formOf({ ...PHARMACY }));
      await toEntranceCard(v);

      await v.say('нет');
      await asked('Что поправить? Нажмите строку или назовите её.');
      expect(v.last()).toBe('Что поправить? Назовите: ступени, высота, дверь или пандус.');
      // Отказ ничего не стёр.
      expect(s.form().facts).toMatchObject({ steps: 2, stepHeightCm: 15, doorWidthCm: 90, ramp: 'none' });

      await v.say('дверь');
      await asked('Ширина двери, см?');
      await v.say('сто');

      await asked('Проверьте вход. Всё верно?');
      expect(v.last()).toMatch(/^Дверь 100 сантиметров\. Проверьте вход:/);
      expect(row('Ширина двери').textContent).toContain('100 см');
      await v.say('да');
      await asked('Что мешает внутри здания?');
      expect(s.form().facts.doorWidthCm).toBe(100);
    });

    it('молчание карточку не подтверждает: помощник ждёт нажатия', async () => {
      const user = userEvent.setup();
      const v = scriptedVoice();
      const s = setup(v, formOf({ ...PHARMACY }));
      await toEntranceCard(v);
      const listens = v.voice.listen.mock.calls.length;
      const phrases = v.spoken.length;

      await v.silence();

      await hint('Не услышал ответа. Нажмите микрофон, когда будете готовы, или ответьте нажатием.');
      expect((document.querySelector('.vg-state')?.textContent ?? '')).toContain('Жду ответа');
      await asked('Проверьте вход. Всё верно?');
      expect(v.voice.listen).toHaveBeenCalledTimes(listens);
      expect(v.listening()).toBe(false);

      // Нажатие на микрофон слушает снова, вопрос заново не читается.
      await user.click(button('Ответить голосом'));
      await waitFor(() => expect(v.voice.listen).toHaveBeenCalledTimes(listens + 1));
      expect(v.spoken).toHaveLength(phrases);
      await v.say('да');
      await asked('Что мешает внутри здания?');
      expect(s.onSend).not.toHaveBeenCalled();
    });
  });

  describe('итоговая карточка', () => {
    it('молчание не отправляет: помощник ждёт нажатия', async () => {
      const v = scriptedVoice();
      const s = setup(v, formOf({ ...PHARMACY }));
      await toFinalCard(v);

      await v.silence();
      await hint(/Не услышал ответа/);
      expect(s.onSend).not.toHaveBeenCalled();
      expect(v.listening()).toBe(false);
    });

    it('«дальше» на итоговой карточке не отправляет, а подсказывает слова', async () => {
      const v = scriptedVoice();
      const s = setup(v, formOf({ ...PHARMACY }));
      await toFinalCard(v);

      await v.say('дальше');
      await hint('Скажите «отправить» или «изменить».');
      expect(s.onSend).not.toHaveBeenCalled();
      await v.say('да');
      expect(s.onSend).toHaveBeenCalledTimes(1);
    });

    it('«изменить» спрашивает строку; «название» ведёт к вопросу и возвращает к карточке', async () => {
      const v = scriptedVoice();
      const s = setup(v, formOf({ ...PHARMACY }));
      await toFinalCard(v);

      await v.say('изменить');
      await asked('Что поправить? Нажмите строку или назовите её.');
      expect(v.last()).toBe('Что поправить? Назовите: название, место, вход, здание или туалет.');
      await v.say('название');
      await asked('Как называется место?');
      await v.say('Забота');

      await asked('Отправить на проверку?');
      expect(row('Название').textContent).toContain('Забота');
      expect(s.form().facts.name).toBe('Забота');
      expect(s.onSend).not.toHaveBeenCalled();
    });

    it('без категории «отправить» сначала спрашивает, что это за место', async () => {
      const v = scriptedVoice();
      const s = setup(v, formOf({ ...PHARMACY, category: null, subtype: null }));
      await toFinalCard(v);

      await v.say('отправить');
      await asked('Что это за место?');
      expect(screen.getByText('Осталось выбрать, что это за место.')).toBeTruthy();
      expect(s.onSend).not.toHaveBeenCalled();

      await v.say('аптека');
      await asked('Отправить на проверку?');
      await v.say('отправить');
      expect(s.onSend).toHaveBeenCalledTimes(1);
      expect(s.form().facts).toMatchObject({ category: 'health', subtype: 'Аптека' });
    });

    it('идёт отправка: кнопки заблокированы; отказ сервера виден и сказан вслух', async () => {
      const user = userEvent.setup();
      const v = scriptedVoice();
      const s = setup(v, formOf({ ...PHARMACY }));
      await toFinalCard(v);
      await v.say('отправить');
      expect(s.onSend).toHaveBeenCalledTimes(1);

      s.redraw({ sending: true });
      expect(button('Отправляю…').disabled).toBe(true);
      expect(button('Изменить').disabled).toBe(true);
      expect(button('Ответить голосом').disabled).toBe(true);
      expect((document.querySelector('.vg-state')?.textContent ?? '')).toContain('Отправляю…');

      s.redraw({ sending: false, sendError: 'Нет связи с сервером.' });
      expect(screen.getByRole('alert').textContent).toBe('Нет связи с сервером.');
      await waitFor(() => expect(v.last()).toBe('Не получилось отправить. Нет связи с сервером.'));
      await user.click(button('Повторить'));
      expect(s.onSend).toHaveBeenCalledTimes(2);
    });

    // ОШИБКА в VoiceGuide.tsx (edit, строка 436): `returnRef` хранит один адрес возврата.
    // Правка строки внутри карточки входа, открытой из итоговой карточки, затирает
    // возврат к итогу: после «Верно» человек заново проходит «В здании» и «Туалет».
    it('вход открыт из итоговой карточки, в нём поправлена дверь: «Верно» возвращает к итогу', async () => {
      const user = userEvent.setup();
      const v = scriptedVoice({ canHear: false });
      setup(v, formOf({ ...PHARMACY }));
      for (const question of ENTRANCE_QUESTIONS) {
        await asked(question);
        await user.click(button('Пропустить'));
      }
      await asked('Проверьте вход. Всё верно?');
      await user.click(button('Верно'));
      await asked('Что мешает внутри здания?');
      await user.click(button('Пропустить'));
      await asked('Есть ли туалет для посетителей?');
      await user.click(button('Пропустить'));
      await asked('Отправить на проверку?');

      await user.click(row('Вход'));
      await asked('Проверьте вход. Всё верно?');
      await user.click(row('Ширина двери'));
      await asked('Ширина двери, см?');
      await user.type(screen.getByLabelText('Сантиметры'), '100{Enter}');
      await asked('Проверьте вход. Всё верно?');
      await user.click(button('Верно'));

      expect(await screen.findByText(/Отправить на проверку\?|Что мешает внутри здания\?/, { selector: '.vg-ask' })).toHaveProperty(
        'textContent',
        'Отправить на проверку?',
      );
    });

    // ОШИБКА в VoiceGuide.tsx (advance, строка 423): возврат к карточке срабатывает раньше,
    // чем следующий зависимый вопрос. Туалет исправлен на «есть» из итоговой карточки,
    // а «заедет ли на коляске» уже не спрашивается.
    it('туалет исправлен на «есть» из итоговой карточки: доступность на коляске спрашивается', async () => {
      const v = scriptedVoice();
      setup(v, formOf({ ...PHARMACY }, { amenities: { toilet: 'no' } }));
      await toFinalCard(v);

      await v.say('исправь туалет');
      await asked('Есть ли туалет для посетителей?');
      await v.say('есть');

      expect(
        await screen.findByText(/Отправить на проверку\?|Заедет ли в туалет человек на коляске\?/, { selector: '.vg-ask' }),
      ).toHaveProperty('textContent', 'Заедет ли в туалет человек на коляске?');
    });
  });

  it('непонятный ответ: один повтор вопроса, потом помощник ждёт нажатия', async () => {
    const v = scriptedVoice();
    const s = setup(v);
    await asked('Что это за место?');

    await v.say('синий');
    await hint('Не разобрал. Повторите, пожалуйста.');
    expect(v.last()).toBe('Не разобрал. Повторите, пожалуйста.');
    const listens = v.voice.listen.mock.calls.length;
    expect(listens).toBe(2);

    await v.say('зелёный');
    await hint('Не разобрал. Ответьте нажатием или нажмите микрофон и скажите ещё раз.');
    // Услышанное остаётся на экране: видно, что именно не подошло.
    expect(screen.getByText('«зелёный»')).toBeTruthy();
    expect(v.voice.listen).toHaveBeenCalledTimes(listens);
    expect(v.listening()).toBe(false);
    await asked('Что это за место?');
    expect(s.onFacts).not.toHaveBeenCalled();
  });

  it('команды голосом: «повтори», «пропусти», «назад»', async () => {
    const v = scriptedVoice();
    const s = setup(v);

    await asked('Что это за место?');
    // Возвращаться некуда: вопрос звучит ещё раз.
    await v.say('назад');
    await waitFor(() => expect(v.spoken).toHaveLength(2));
    await asked('Что это за место?');
    await v.say('аптека');
    await asked('Как называется место?');

    await v.say('повтори');
    await waitFor(() => expect(v.spoken.filter((phrase) => phrase.includes('Как называется место?'))).toHaveLength(2));
    // Второй раз без «Аптека.»: записанное уже подтверждено.
    expect(v.last()).toBe('Как называется место? Если названия нет, скажите: пропустить.');

    await v.say('пропусти');
    await asked('Сколько ступеней у входа?');
    expect(s.form().facts.name).toBe('');

    await v.say('назад');
    await asked('Как называется место?');
    await v.say('Здоровье');
    await asked('Сколько ступеней у входа?');
    expect(s.form().facts.name).toBe('Здоровье');
    expect(s.onClose).not.toHaveBeenCalled();
  });

  it.each(['сам', 'вручную', 'стоп', 'заполню сам'])('«%s» закрывает режим', async (word) => {
    const v = scriptedVoice();
    const s = setup(v);
    await asked('Что это за место?');

    await v.say(word);

    expect(s.onClose).toHaveBeenCalledTimes(1);
    expect(s.onFacts).not.toHaveBeenCalled();
  });

  it('крестик «Заполню сам» закрывает режим', async () => {
    const user = userEvent.setup();
    const v = scriptedVoice();
    const s = setup(v);
    await asked('Что это за место?');

    await user.click(button('Заполню сам'));
    expect(s.onClose).toHaveBeenCalledTimes(1);
  });

  it('без распознавания речи весь путь проходится нажатиями', async () => {
    const user = userEvent.setup();
    const v = scriptedVoice({ canHear: false });
    const s = setup(v);

    await asked('Что это за место?');
    expect(screen.getByText('Этот браузер не слышит голос. Отвечайте нажатием.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ответить голосом' })).toBeNull();
    // Назад идти некуда.
    expect(button('Назад').disabled).toBe(true);
    await user.click(chip('Категория', 'Здоровье'));
    await asked('Какой именно тип?');
    await user.click(chip('Тип объекта', 'Аптека'));

    await asked('Как называется место?');
    await user.click(button('Пропустить'));
    await asked('Сколько ступеней у входа?');
    await user.click(button('Назад'));
    await asked('Как называется место?');
    await user.type(screen.getByLabelText('Название'), 'Здоровье');
    await user.click(button('Готово'));

    await asked('Сколько ступеней у входа?');
    await user.click(chip('Ступени', '2'));
    await asked('Высота ступени, см?');
    // Не число: остаёмся на вопросе.
    await user.type(screen.getByLabelText('Сантиметры'), 'много');
    await user.click(button('Готово'));
    await hint('Нужно число в сантиметрах.');
    await user.clear(screen.getByLabelText('Сантиметры'));
    await user.type(screen.getByLabelText('Сантиметры'), '15');
    await user.click(button('Готово'));
    await asked('Ширина двери, см?');
    await user.type(screen.getByLabelText('Сантиметры'), '90{Enter}');
    await asked('Есть ли пандус?');
    await user.click(chip('Пандус', 'Нет'));

    await asked('Проверьте вход. Всё верно?');
    // Карандаш в строке ведёт к вопросу и возвращает к карточке.
    await user.click(row('Ширина двери'));
    await asked('Ширина двери, см?');
    await user.type(screen.getByLabelText('Сантиметры'), '100');
    await user.click(button('Готово'));
    await asked('Проверьте вход. Всё верно?');
    expect(row('Ширина двери').textContent).toContain('100 см');
    // «Изменить» просит назвать строку; нажатие на строку ведёт туда же.
    await user.click(button('Изменить'));
    await asked('Что поправить? Нажмите строку или назовите её.');
    await user.click(row('Ступени'));
    await asked('Сколько ступеней у входа?');
    await user.click(chip('Ступени', '1'));
    await asked('Проверьте вход. Всё верно?');
    await user.click(button('Верно'));

    await asked('Что мешает внутри здания?');
    expect(button('Ничего не мешает')).toBeTruthy();
    await user.click(chip('Что мешает в здании', 'Ступени внутри'));
    await user.click(button('Готово'));
    await asked('Есть ли туалет для посетителей?');
    await user.click(chip('Туалет', 'Есть'));
    await asked('Заедет ли в туалет человек на коляске?');
    await user.click(chip('Доступен на коляске', 'Да'));

    await asked('Отправить на проверку?');
    expect(row('Место').textContent).toContain('Аптека');
    expect(row('Название').textContent).toContain('Здоровье');
    expect(row('Вход').textContent).toContain('1 ступень, высота 15 см, дверь 100 см, пандуса нет');
    expect(row('В здании').textContent).toContain('ступени внутри');
    expect(row('Туалет').textContent).toContain('есть, на коляске доступен');
    expect(s.onSend).not.toHaveBeenCalled();
    await user.click(button('Отправить'));

    expect(s.onSend).toHaveBeenCalledTimes(1);
    expect(v.voice.listen).not.toHaveBeenCalled();
    expect(s.form().facts).toEqual({
      category: 'health',
      subtype: 'Аптека',
      name: 'Здоровье',
      steps: 1,
      stepHeightCm: 15,
      doorWidthCm: 100,
      ramp: 'none',
    });
    expect(s.form().amenities).toMatchObject({ insideSteps: 'yes', toilet: 'yes', toiletAccessible: 'yes' });
    // Вопросы всё равно звучали: голос есть, нет только распознавания.
    expect(v.spoken.some((phrase) => phrase.includes('Отправить на проверку?'))).toBe(true);
  });

  it('по фото: «Верно» нажатием оставляет прочитанное', async () => {
    const user = userEvent.setup();
    const v = scriptedVoice({ canHear: false });
    const s = setup(
      v,
      formOf(
        { ...PHARMACY },
        { aiFields: new Set<keyof EntranceFacts>(['steps', 'stepHeightCm', 'doorWidthCm', 'ramp']) },
      ),
    );

    await asked('Что это за место?');
    await user.click(button('Пропустить'));
    await asked('Как называется место?');
    await user.click(button('Пропустить'));
    await asked('По снимку: 2 ступени. Верно?');
    await user.click(button('Верно'));
    await asked('По снимку высота ступени около 15 см. Верно?');
    await user.click(button('Верно'));
    await asked('По снимку ширина двери около 90 см. Верно?');
    await user.click(button('Верно'));
    await asked('По снимку: пандуса нет. Верно?');
    await user.click(button('Верно'));

    await asked('Проверьте вход. Всё верно?');
    expect(s.form().facts).toMatchObject({ steps: 2, stepHeightCm: 15, doorWidthCm: 90, ramp: 'none' });
    expect(s.form().aiFields.size).toBe(0);
  });

  it('микрофон запрещён: подсказка, путь нажатием остаётся, микрофон можно попросить снова', async () => {
    const user = userEvent.setup();
    const v = scriptedVoice();
    const s = setup(v);
    await asked('Что это за место?');

    await v.deny();
    await hint('Микрофон недоступен. Проверьте разрешение микрофона и диктовку в настройках телефона. Пока отвечайте нажатием.');
    expect((document.querySelector('.vg-state')?.textContent ?? '')).toContain('Жду ответа');

    await user.click(chip('Категория', 'Здоровье'));
    await asked('Какой именно тип?');
    // Вопрос прозвучал, но сам помощник больше не слушает.
    await waitFor(() => expect(v.last()).toMatch(/Какой именно тип\?/));
    expect(v.voice.listen).toHaveBeenCalledTimes(1);
    expect(s.form().facts.category).toBe('health');

    // Нажатие — жест: им можно снова попросить микрофон.
    await user.click(button('Ответить голосом'));
    await waitFor(() => expect(v.voice.listen).toHaveBeenCalledTimes(2));
    await v.say('аптека');
    await asked('Как называется место?');
    expect(s.form().facts.subtype).toBe('Аптека');
    // Микрофон разрешён: следующий вопрос снова слушает сам.
    await waitFor(() => expect(v.voice.listen).toHaveBeenCalledTimes(3));
  });

  it('без фото первый вопрос — снять вход; пока помощник читает снимок, вопросы о входе ждут', async () => {
    const user = userEvent.setup();
    const v = scriptedVoice();
    const s = setup(v, formOf({}, { hasPhoto: false }));

    await asked('Сфотографируйте вход целиком');
    expect(v.spoken).toEqual(['Сфотографируйте вход целиком. Кнопка камеры на экране.']);
    expect(v.voice.listen).not.toHaveBeenCalled();
    expect(button('Ответить голосом').disabled).toBe(true);
    expect(button('Пропустить').disabled).toBe(true);
    await user.click(button('Камера'));
    expect(s.onTakePhoto).toHaveBeenCalledTimes(1);

    // Фото снято, помощник его читает: о месте можно спросить сразу.
    await s.update((form) => ({ ...form, hasPhoto: true, looking: true }));
    await asked('Что это за место?');
    await v.say('аптека');
    await asked('Как называется место?');
    await v.say('пропустить');

    // Вопрос о ступенях ждёт снимка: не звучит и не слушает.
    await waitFor(() => expect((document.querySelector('.vg-state')?.textContent ?? '')).toContain('Смотрю снимок…'));
    expect(button('Ответить голосом').disabled).toBe(true);
    expect(v.spoken.some((phrase) => /ступен/i.test(phrase))).toBe(false);
    expect(v.listening()).toBe(false);

    await s.update((form) => ({
      ...form,
      looking: false,
      facts: { ...form.facts, steps: 2, ramp: 'none' },
      aiFields: new Set<keyof EntranceFacts>(['steps', 'ramp']),
    }));
    await asked('По снимку: 2 ступени. Верно?');
    await waitFor(() => expect(v.last()).toBe('По снимку: 2 ступени. Верно? Или назовите число.'));
    await v.say('да');
    await asked('Высота ступени, см?');
  });

  it('голос выключен: вопросы остаются текстом, микрофон слушает', async () => {
    const user = userEvent.setup();
    const v = scriptedVoice();
    setup(v);
    await asked('Что это за место?');
    expect(v.spoken).toHaveLength(1);

    await user.click(button('Выключить голос'));
    expect(button('Включить голос').getAttribute('aria-pressed')).toBe('true');
    await v.say('аптека');
    await asked('Как называется место?');
    await v.say('Здоровье');
    await asked('Сколько ступеней у входа?');
    expect(v.spoken).toHaveLength(1);

    await user.click(button('Включить голос'));
    await v.say('две');
    await asked('Высота ступени, см?');
    expect(v.spoken).toHaveLength(2);
    expect(v.last()).toMatch(/^2 ступени\. Какая высота ступени/);
  });

  it('голос выключен посреди фразы: помощник замолкает и сразу слушает', async () => {
    const user = userEvent.setup();
    const v = scriptedVoice({ holdSpeech: true });
    setup(v);
    await asked('Что это за место?');
    expect((document.querySelector('.vg-state')?.textContent ?? '')).toContain('Говорю…');
    expect(v.voice.listen).not.toHaveBeenCalled();

    await user.click(button('Выключить голос'));

    await waitFor(() => expect(v.voice.listen).toHaveBeenCalledTimes(1));
    expect((document.querySelector('.vg-state')?.textContent ?? '')).toContain('Слушаю…');
    await v.say('аптека');
    await asked('Как называется место?');
    expect(v.spoken).toHaveLength(1);
  });

  it('браузер без синтеза речи: кнопки звука нет, вопросы текстом, микрофон слушает', async () => {
    const v = scriptedVoice({ canSpeak: false });
    setup(v);

    await asked('Что это за место?');
    expect(screen.queryByRole('button', { name: 'Выключить голос' })).toBeNull();
    await v.say('аптека');
    await asked('Как называется место?');
    expect(v.voice.speak).not.toHaveBeenCalled();
  });

  it('ответ нажатием во время записи: оборванная запись за молчание не считается', async () => {
    const user = userEvent.setup();
    const v = scriptedVoice();
    setup(v);
    await asked('Что это за место?');
    await waitFor(() => expect(v.listening()).toBe(true));

    await user.click(chip('Категория', 'Здоровье'));

    await asked('Какой именно тип?');
    await waitFor(() => expect(v.voice.listen).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/Не услышал ответа/)).toBeNull();
    await v.say('аптека');
    await asked('Как называется место?');
  });

  it('кнопка микрофона во время записи останавливает её без упрёка', async () => {
    const user = userEvent.setup();
    const v = scriptedVoice();
    setup(v);
    await asked('Что это за место?');
    await waitFor(() => expect((document.querySelector('.vg-state')?.textContent ?? '')).toContain('Слушаю…'));

    await user.click(button('Остановить запись'));

    await waitFor(() => expect((document.querySelector('.vg-state')?.textContent ?? '')).toContain('Жду ответа'));
    expect(v.listening()).toBe(false);
    expect(screen.queryByText(/Не услышал ответа/)).toBeNull();
    await user.click(button('Ответить голосом'));
    await waitFor(() => expect(v.listening()).toBe(true));
  });

  it('счётчик шагов считает только вопросы, которые будут заданы', async () => {
    const v = scriptedVoice();
    setup(v, formOf({ ...PHARMACY, steps: 0, stepHeightCm: null }));

    // Тип выбран, ступеней нет, туалет не отмечен: без типа, высоты и доступности туалета.
    await asked('Что это за место?');
    expect(screen.getByText('1 из 9')).toBeTruthy();
    await v.say('дальше');
    await asked('Как называется место?');
    expect(screen.getByText('2 из 9')).toBeTruthy();
  });
});

describe('VoiceGuide: защита от самоответа и сбоев микрофона', () => {
  afterEach(cleanup);

  it('микрофон поймал хвост вопроса «Отправить на проверку?»: это эхо, отправки нет', async () => {
    const v = scriptedVoice();
    const s = setup(v, formOf({ ...PHARMACY }));
    await toFinalCard(v);

    await v.say('аптека здоровье отправить на проверку'); // слова нашей же фразы
    // Послушали ещё раз: ответа не было, отправлять нечего.
    await waitFor(() => expect(v.listening()).toBe(true));
    expect(s.onSend).not.toHaveBeenCalled();

    await v.silence();
    await hint(/Не услышал ответа/);
    expect(s.onSend).not.toHaveBeenCalled();
  });

  it('длинная фраза с «да» внутри на итоговой карточке не отправляет', async () => {
    const v = scriptedVoice();
    const s = setup(v, formOf({ ...PHARMACY }));
    await toFinalCard(v);

    await v.say('да вот соседи говорят что там раньше был магазин');
    await hint('Не разобрал. Повторите, пожалуйста.');
    expect(s.onSend).not.toHaveBeenCalled();

    await v.say('да');
    await waitFor(() => expect(s.onSend).toHaveBeenCalledTimes(1));
  });

  it('«не знаю» на карточке входа её не подтверждает', async () => {
    const v = scriptedVoice();
    setup(v, formOf({ ...PHARMACY }));
    await toEntranceCard(v);

    await v.say('не знаю');
    await hint(/Не разобрал/);
    expect(screen.queryByText('Что мешает внутри здания?', { selector: '.vg-ask' })).toBeNull();
  });

  it('браузер принимает запуск, но не слушает: со второго раза помощник переходит на нажатие', async () => {
    const user = userEvent.setup();
    const v = scriptedVoice();
    setup(v);
    await asked('Что это за место?');

    await v.unstarted();
    await hint(/Не услышал ответа/);

    await user.click(button('Ответить голосом'));
    await v.unstarted();
    await hint(/Здесь распознавание речи не работает/);

    // Вопросы остаются голосом, но микрофон больше не открывается сам.
    await user.click(chip('Категория', 'Здоровье'));
    await asked('Какой именно тип?');
    await waitFor(() => expect(v.last()).toMatch(/Какой именно тип\?/));
    expect(v.listening()).toBe(false);
  });

  it('правка внутри правки возвращает к итоговой карточке, а не гонит заново по зданию', async () => {
    const v = scriptedVoice();
    setup(v, formOf({ ...PHARMACY }));
    await toFinalCard(v);

    await v.say('исправь вход');
    await asked('Проверьте вход. Всё верно?');
    await v.say('дверь');
    await asked('Ширина двери, см?');
    await v.say('сто');
    await asked('Проверьте вход. Всё верно?');
    await v.say('да');
    await asked('Отправить на проверку?');
  });
});
