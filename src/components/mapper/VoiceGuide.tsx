import { Camera, Check, ChevronLeft, Mic, Pencil, Square, Volume2, VolumeX, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { RampType } from '../../shared/index';
import { CATEGORIES } from '../../shared/index';
import { BrandMark } from '../BrandMark';
import { DOOR_WIDTH_RANGE, STEP_HEIGHT_RANGE, SUBTYPES, type Amenities, type EntranceFacts } from './assistant';
import {
  matchCategory,
  matchField,
  matchSubtype,
  parseCmSaid,
  parseCommand,
  parseInsideBarriers,
  parseNumberRu,
  parseRamp,
  parseSteps,
  parseToiletAccess,
  parseYesNo,
} from './voiceAnswers';
import type { VoiceIO } from './voiceSpeech';

/**
 * ПРОБА (7.12, слово Алхаса «сделай вариант пробный»): голос ведёт по тем же
 * полям «Нового объекта» по одному вопросу. Отдельного пути нет: лист стоит
 * внизу того же экрана, поля над ним заполняются на глазах.
 *
 * Правила из образцов (Mindtrip, Tiimo, Lifesum, Cal AI):
 * - один вопрос за раз, он же текстом на экране;
 * - мелкое подтверждается повтором в следующей фразе («Аптека. Как называется?»);
 * - цифры входа и отправка подтверждаются карточкой «Верно / Изменить»;
 * - молчание согласием не считается: без ответа помощник ждёт нажатия;
 * - любой вопрос можно пропустить, на любой ответить нажатием.
 */

export type GuideStep =
  | 'photo'
  | 'category'
  | 'subtype'
  | 'name'
  | 'steps'
  | 'stepHeight'
  | 'door'
  | 'ramp'
  | 'checkEntrance'
  | 'inside'
  | 'toilet'
  | 'toiletAccess'
  | 'final';

export type GuideSection = 'photo' | 'place' | 'entrance' | 'inside';

type Light = 'green' | 'yellow' | 'red';

export interface GuideForm {
  hasPhoto: boolean;
  /** Помощник ещё читает снимок: вопросы о входе ждут его. */
  looking: boolean;
  facts: EntranceFacts;
  /** Поля, прочитанные по фото: о них спрашиваем «верно?». */
  aiFields: ReadonlySet<keyof EntranceFacts>;
  amenities: Amenities;
  address: string;
  status: Light | null;
  statusReason: string;
}

interface VoiceGuideProps {
  voice: VoiceIO;
  form: GuideForm;
  sending: boolean;
  sendError: string | null;
  onFacts: (patch: Partial<EntranceFacts>) => void;
  onAmenity: (patch: Partial<Amenities>) => void;
  onTakePhoto: () => void;
  /** Какой раздел анкеты показать над листом. */
  onSection: (section: GuideSection) => void;
  onSend: () => void;
  onClose: () => void;
}

const ORDER: GuideStep[] = [
  'photo',
  'category',
  'subtype',
  'name',
  'steps',
  'stepHeight',
  'door',
  'ramp',
  'checkEntrance',
  'inside',
  'toilet',
  'toiletAccess',
  'final',
];

const SECTION: Record<GuideStep, GuideSection> = {
  photo: 'photo',
  category: 'place',
  subtype: 'place',
  name: 'place',
  steps: 'entrance',
  stepHeight: 'entrance',
  door: 'entrance',
  ramp: 'entrance',
  checkEntrance: 'entrance',
  inside: 'inside',
  toilet: 'inside',
  toiletAccess: 'inside',
  final: 'photo',
};

/** Вопросы о входе ждут, пока помощник дочитает снимок. */
const NEEDS_EYES: GuideStep[] = ['steps', 'stepHeight', 'door', 'ramp', 'checkEntrance', 'final'];

const RAMP_SAY: Record<RampType, string> = {
  none: 'пандуса нет',
  permanent: 'постоянный пандус',
  portable_available: 'приставной пандус на месте',
  portable_on_request: 'приставной пандус по просьбе',
  lift: 'подъёмник',
};

/** То же для строки «Пандус» в карточке. */
const RAMP_ROW: Record<RampType, string> = {
  none: 'нет',
  permanent: 'постоянный',
  portable_available: 'приставной, на месте',
  portable_on_request: 'приставной, по просьбе',
  lift: 'подъёмник',
};

const RAMP_CHIPS: [RampType, string][] = [
  ['none', 'Нет'],
  ['permanent', 'Постоянный'],
  ['portable_available', 'Приставной'],
  ['portable_on_request', 'Приставной, по просьбе'],
  ['lift', 'Подъёмник'],
];

const STATUS_SAY: Record<Light, string> = { green: 'доступно', yellow: 'частично доступно', red: 'недоступно' };

const ENTRANCE_FIELDS = [
  { key: 'stepHeight', words: ['высот'] },
  { key: 'steps', words: ['ступен', 'порог', 'лестниц'] },
  { key: 'door', words: ['двер', 'ширин'] },
  { key: 'ramp', words: ['пандус', 'подъемник'] },
] as const;

const FINAL_FIELDS = [
  { key: 'name', words: ['назван', 'имя'] },
  { key: 'category', words: ['категори', 'тип', 'место'] },
  { key: 'toilet', words: ['туалет'] },
  { key: 'inside', words: ['здани', 'внутри'] },
  ...ENTRANCE_FIELDS,
  { key: 'checkEntrance', words: ['вход', 'замер'] },
] as const;

const WHICH_ENTRANCE = 'Что поправить? Назовите: ступени, высота, дверь или пандус.';
const WHICH_FINAL = 'Что поправить? Назовите: название, место, вход, здание или туалет.';

function stepsText(n: number): string {
  if (n === 0) return 'ступеней нет';
  const tens = n % 100;
  const ones = n % 10;
  const word = tens >= 11 && tens <= 14 ? 'ступеней' : ones === 1 ? 'ступень' : ones >= 2 && ones <= 4 ? 'ступени' : 'ступеней';
  return `${n} ${word}`;
}

/** На экране «15 см», вслух «15 сантиметров»: синтез читает сокращение по буквам. */
function aloud(text: string): string {
  return text.replace(/(\d+)\s*см(?![а-яё])/giu, (_, digits: string) => {
    const n = Number(digits);
    const tens = n % 100;
    const ones = n % 10;
    const word =
      tens >= 11 && tens <= 14 ? 'сантиметров' : ones === 1 ? 'сантиметр' : ones >= 2 && ones <= 4 ? 'сантиметра' : 'сантиметров';
    return `${digits} ${word}`;
  });
}

function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/ё/g, 'е')
    .split(/[^а-яa-z0-9]+/u)
    .filter(Boolean);
}

/** Услышанное похоже на то, что мы сами только что сказали: три и более слова, почти все из нашей фразы. */
function isEcho(heard: string, spoken: string): boolean {
  const mine = new Set(wordsOf(spoken));
  const theirs = wordsOf(heard);
  if (theirs.length < 3) return false;
  return theirs.filter((word) => mine.has(word)).length / theirs.length >= 0.85;
}

function capital(text: string): string {
  const clean = text.trim().replace(/[.!?,;:]+$/u, '');
  return clean ? clean[0].toUpperCase() + clean.slice(1) : '';
}

function applies(step: GuideStep, form: GuideForm): boolean {
  switch (step) {
    case 'photo':
      return !form.hasPhoto;
    case 'subtype':
      return !!form.facts.category && !form.facts.subtype && (SUBTYPES[form.facts.category] ?? []).length > 0;
    case 'stepHeight':
      return (form.facts.steps ?? 0) > 0;
    case 'toiletAccess':
      return form.amenities.toilet === 'yes';
    default:
      return true;
  }
}

/** После правки из карточки: вопрос, который стал нужен из-за нового ответа и ещё не задан. */
function newlyNeeded(from: GuideStep, form: GuideForm): GuideStep | null {
  if (from === 'steps' && (form.facts.steps ?? 0) > 0 && form.facts.stepHeightCm == null) return 'stepHeight';
  if (from === 'toilet' && form.amenities.toilet === 'yes' && form.amenities.toiletAccessible === 'unknown') return 'toiletAccess';
  return null;
}

function nextStep(from: GuideStep, form: GuideForm): GuideStep | null {
  for (let i = ORDER.indexOf(from) + 1; i < ORDER.length; i += 1) {
    if (applies(ORDER[i], form)) return ORDER[i];
  }
  return null;
}

function placeTitle(form: GuideForm): string {
  const kind = form.facts.subtype ?? CATEGORIES.find((c) => c.slug === form.facts.category)?.ru ?? 'Место';
  const name = form.facts.name.trim();
  return name ? `${kind} «${name}»` : kind;
}

function entranceList(form: GuideForm): string[] {
  const { steps, stepHeightCm, doorWidthCm, ramp } = form.facts;
  const parts: string[] = [];
  if (steps != null) parts.push(stepsText(steps));
  if ((steps ?? 0) > 0 && stepHeightCm != null) parts.push(`высота ${stepHeightCm} см`);
  if (doorWidthCm != null) parts.push(`дверь ${doorWidthCm} см`);
  if (ramp) parts.push(RAMP_SAY[ramp]);
  return parts;
}

function insideList(amenities: Amenities): string[] {
  const parts: string[] = [];
  if (amenities.insideSteps === 'yes') parts.push('ступени внутри');
  if (amenities.insideDoorsWide === 'no') parts.push('двери уже 75 см');
  if (amenities.elevator === 'no') parts.push('нет лифта');
  return parts;
}

function toiletText(amenities: Amenities): string {
  if (amenities.toilet === 'no') return 'нет';
  if (amenities.toilet !== 'yes') return 'не указан';
  if (amenities.toiletAccessible === 'yes') return 'есть, на коляске доступен';
  if (amenities.toiletAccessible === 'partial') return 'есть, доступен частично';
  if (amenities.toiletAccessible === 'no') return 'есть, на коляске недоступен';
  return 'есть';
}

interface Prompt {
  /** Вопрос на экране. */
  ask: string;
  /** Что произносится; по умолчанию то же, что на экране. */
  say?: string;
  /** После вопроса включается микрофон. */
  listen: boolean;
}

function promptOf(step: GuideStep, form: GuideForm, plain: boolean): Prompt {
  const { facts } = form;
  const seen = (key: keyof EntranceFacts) => !plain && form.aiFields.has(key) && facts[key] != null;
  switch (step) {
    case 'photo':
      return { ask: 'Сфотографируйте вход целиком', say: 'Сфотографируйте вход целиком. Кнопка камеры на экране.', listen: false };
    case 'category':
      return { ask: 'Что это за место?', say: 'Что это за место? Например: аптека, кафе, школа.', listen: true };
    case 'subtype': {
      const some = (SUBTYPES[facts.category ?? ''] ?? []).slice(0, 3).join(', ').toLowerCase();
      return { ask: 'Какой именно тип?', say: `Какой именно тип? Например: ${some}.`, listen: true };
    }
    case 'name':
      return {
        ask: 'Как называется место?',
        say: 'Как называется место? Если названия нет, скажите: пропустить.',
        listen: true,
      };
    case 'steps':
      if (seen('steps')) {
        const text = stepsText(facts.steps ?? 0);
        return { ask: `По снимку: ${text}. Верно?`, say: `По снимку: ${text}. Верно? Или назовите число.`, listen: true };
      }
      return {
        ask: 'Сколько ступеней у входа?',
        say: 'Сколько ступеней у входа? Если ступеней нет, скажите: нет.',
        listen: true,
      };
    case 'stepHeight':
      if (seen('stepHeightCm')) {
        return {
          ask: `По снимку высота ступени около ${facts.stepHeightCm} см. Верно?`,
          say: `По снимку высота ступени около ${facts.stepHeightCm} сантиметров. Верно? Или назовите свою.`,
          listen: true,
        };
      }
      return {
        ask: 'Высота ступени, см?',
        say: 'Какая высота ступени в сантиметрах? Не мерили, скажите: пропустить.',
        listen: true,
      };
    case 'door':
      if (seen('doorWidthCm')) {
        return {
          ask: `По снимку ширина двери около ${facts.doorWidthCm} см. Верно?`,
          say: `По снимку ширина двери около ${facts.doorWidthCm} сантиметров. Верно? Или назовите свою.`,
          listen: true,
        };
      }
      return {
        ask: 'Ширина двери, см?',
        say: 'Какая ширина двери в сантиметрах? Не мерили, скажите: пропустить.',
        listen: true,
      };
    case 'ramp':
      if (seen('ramp') && facts.ramp) {
        return { ask: `По снимку: ${RAMP_SAY[facts.ramp]}. Верно?`, listen: true };
      }
      return {
        ask: 'Есть ли пандус?',
        say: 'Есть ли пандус? Постоянный, приставной, подъёмник или нет.',
        listen: true,
      };
    case 'checkEntrance': {
      const list = entranceList(form).join(', ');
      const light = form.status ? ` Метка: ${STATUS_SAY[form.status]}.` : '';
      return {
        ask: 'Проверьте вход. Всё верно?',
        say: `Проверьте вход: ${list || 'данных нет'}.${light} Верно?`,
        listen: true,
      };
    }
    case 'inside':
      return {
        ask: 'Что мешает внутри здания?',
        say: 'Что мешает внутри здания: ступени, узкие двери, нет лифта? Если ничего, скажите: ничего.',
        listen: true,
      };
    case 'toilet':
      return { ask: 'Есть ли туалет для посетителей?', listen: true };
    case 'toiletAccess':
      return {
        ask: 'Заедет ли в туалет человек на коляске?',
        say: 'Заедет ли в туалет человек на коляске? Да, частично или нет.',
        listen: true,
      };
    case 'final': {
      const light = form.status ? ` Метка: ${STATUS_SAY[form.status]}.` : '';
      return {
        ask: 'Отправить на проверку?',
        say: `Готово. ${placeTitle(form)}.${light} Отправить на проверку?`,
        listen: true,
      };
    }
  }
}

type Phase = 'speaking' | 'listening' | 'idle';
type RunMode = 'ask' | 'retry' | 'which' | 'listen';

export function VoiceGuide({
  voice,
  form,
  sending,
  sendError,
  onFacts,
  onAmenity,
  onTakePhoto,
  onSection,
  onSend,
  onClose,
}: VoiceGuideProps) {
  const [stepId, setStepId] = useState<GuideStep>('category');
  // Номер запуска вопроса: тот же шаг можно задать заново.
  const [runKey, setRunKey] = useState(0);
  const [phase, setPhase] = useState<Phase>('idle');
  const [heard, setHeard] = useState('');
  const [hint, setHint] = useState('');
  // Что помощник только что записал: видно строкой над вопросом.
  const [echo, setEcho] = useState('');
  const [muted, setMuted] = useState(false);
  const [micOff, setMicOff] = useState(!voice.canHear);
  // Вопрос задаётся заново, без «по снимку… верно?»: человек вернулся его исправить.
  const [plain, setPlain] = useState(false);
  // Человек сказал «изменить», но не назвал что: ждём название строки.
  const [which, setWhich] = useState(false);
  const [typed, setTyped] = useState('');
  // Есть ли куда вернуться кнопкой «Назад».
  const [canBack, setCanBack] = useState(false);

  const formRef = useRef(form);
  const seqRef = useRef(0);
  const modeRef = useRef<RunMode>('ask');
  const echoRef = useRef('');
  const attemptsRef = useRef(0);
  const historyRef = useRef<GuideStep[]>([]);
  // Куда вернуться после правки строки из карточки.
  const returnRef = useRef<GuideStep[]>([]);
  const deafRef = useRef(0);
  const askRef = useRef<HTMLParagraphElement | null>(null);
  useEffect(() => {
    askRef.current?.focus({ preventScroll: true });
  }, []);
  const mutedRef = useRef(false);
  const micOffRef = useRef(!voice.canHear);
  const plainRef = useRef(false);

  // До первого фото вопрос один: снять вход. Дальше идём по своему шагу.
  const shown: GuideStep = form.hasPhoto ? stepId : 'photo';
  const waiting = NEEDS_EYES.includes(shown) && form.looking;
  const checkpoint = shown === 'checkEntrance' || shown === 'final';
  const prompt = promptOf(shown, form, plain);

  useEffect(() => {
    formRef.current = form;
    mutedRef.current = muted;
    micOffRef.current = micOff;
    plainRef.current = plain;
  });

  const jump = (to: GuideStep, from: GuideStep, mode: RunMode = 'ask') => {
    if (to !== from) historyRef.current.push(from);
    setCanBack(historyRef.current.some((step) => step !== 'photo'));
    modeRef.current = mode;
    attemptsRef.current = 0;
    setHeard('');
    setHint('');
    setTyped('');
    setWhich(mode === 'which');
    setStepId(to);
    setRunKey((key) => key + 1);
  };

  /** Ответ записан: говорим, что записали, и идём к следующему вопросу. */
  const advance = (from: GuideStep, after: GuideForm, said = '') => {
    echoRef.current = said;
    setEcho(said);
    const back = returnRef.current[returnRef.current.length - 1];
    if (back && back !== from) {
      // Правка открыла вопрос, которого раньше не было: сначала он, потом возврат к карточке.
      const follow = newlyNeeded(from, after);
      if (follow) {
        setPlain(false);
        jump(follow, from);
        return;
      }
      returnRef.current.pop();
      setPlain(false);
      jump(back, from);
      return;
    }
    setPlain(false);
    const next = nextStep(from, after);
    if (next) jump(next, from);
  };

  /** Вернуться к вопросу, чтобы исправить ответ; после него — обратно к карточке. */
  const edit = (field: GuideStep, from: GuideStep) => {
    returnRef.current.push(from);
    echoRef.current = '';
    setEcho('');
    setPlain(true);
    jump(field, from);
  };

  const again = (mode: RunMode) => {
    modeRef.current = mode;
    setWhich(mode === 'which');
    setRunKey((key) => key + 1);
  };

  const withFacts = (patch: Partial<EntranceFacts>): GuideForm => {
    onFacts(patch);
    const current = formRef.current;
    return { ...current, facts: { ...current.facts, ...patch } };
  };

  const withAmenity = (patch: Partial<Amenities>): GuideForm => {
    onAmenity(patch);
    const current = formRef.current;
    return { ...current, amenities: { ...current.amenities, ...patch } };
  };

  // ---- Ответы: одни и те же для голоса и для нажатия ----

  const answerCategory = (category: string, subtype: string | null) => {
    const label = subtype ?? CATEGORIES.find((c) => c.slug === category)?.ru ?? '';
    advance('category', withFacts({ category, subtype }), `${label}.`);
  };
  const answerSubtype = (subtype: string) => advance('subtype', withFacts({ subtype }), `${subtype}.`);
  const answerName = (name: string) => advance('name', withFacts({ name }), `«${name}».`);
  const answerSteps = (steps: number) => {
    const patch: Partial<EntranceFacts> = steps === 0 ? { steps, stepHeightCm: null } : { steps };
    advance('steps', withFacts(patch), `${capital(stepsText(steps))}.`);
  };
  const answerStepHeight = (cm: number) => advance('stepHeight', withFacts({ stepHeightCm: cm }), `Высота ${cm} см.`);
  const answerDoor = (cm: number) => advance('door', withFacts({ doorWidthCm: cm }), `Дверь ${cm} см.`);
  const answerRamp = (ramp: RampType) => advance('ramp', withFacts({ ramp }), `${capital(RAMP_SAY[ramp])}.`);
  const answerInside = (insideSteps: boolean, narrowDoors: boolean, noElevator: boolean) => {
    const now = formRef.current.amenities;
    const after = withAmenity({
      insideSteps: insideSteps ? 'yes' : now.insideSteps === 'yes' ? 'unknown' : now.insideSteps,
      insideDoorsWide: narrowDoors ? 'no' : now.insideDoorsWide === 'no' ? 'unknown' : now.insideDoorsWide,
      elevator: noElevator ? 'no' : now.elevator === 'no' ? 'unknown' : now.elevator,
    });
    const list = insideList(after.amenities);
    advance('inside', after, list.length > 0 ? `${capital(list.join(', '))}.` : 'Внутри ничего не мешает.');
  };
  const answerToilet = (has: boolean) =>
    advance('toilet', withAmenity({ toilet: has ? 'yes' : 'no' }), has ? 'Туалет есть.' : 'Туалета нет.');
  const answerToiletAccess = (access: 'yes' | 'partial' | 'no') =>
    advance('toiletAccess', withAmenity({ toiletAccessible: access, toilet: 'yes' }), 'Записал.');

  /** Подтвердить прочитанное по фото: значение остаётся, пометка «по фото» снимается. */
  const confirmSeen = (step: GuideStep) => {
    const { facts } = formRef.current;
    if (step === 'steps' && facts.steps != null) answerSteps(facts.steps);
    else if (step === 'stepHeight' && facts.stepHeightCm != null) answerStepHeight(facts.stepHeightCm);
    else if (step === 'door' && facts.doorWidthCm != null) answerDoor(facts.doorWidthCm);
    else if (step === 'ramp' && facts.ramp) answerRamp(facts.ramp);
  };

  const skip = (step: GuideStep) => {
    if (step === 'final') {
      setHint('Скажите «отправить» или «изменить».');
      again('listen');
      return;
    }
    advance(step, formRef.current, '');
  };

  const back = (step: GuideStep) => {
    const previous = historyRef.current.pop();
    setCanBack(historyRef.current.some((step) => step !== 'photo'));
    if (!previous || previous === 'photo') {
      again('ask');
      return;
    }
    returnRef.current = [];
    echoRef.current = '';
    setEcho('');
    setPlain(true);
    modeRef.current = 'ask';
    attemptsRef.current = 0;
    setHeard('');
    setHint('');
    setTyped('');
    setWhich(false);
    setStepId(previous);
    setRunKey((key) => key + 1);
    void step;
  };

  const send = () => {
    const current = formRef.current;
    if (!current.facts.category) {
      // Без категории сервер карточку не примет: спрашиваем её и возвращаемся.
      echoRef.current = 'Осталось выбрать, что это за место.';
      setEcho(echoRef.current);
      returnRef.current.push('final');
      setPlain(true);
      jump('category', 'final');
      return;
    }
    seqRef.current += 1;
    voice.stop();
    setPhase('idle');
    setHint('');
    onSend();
  };

  /** Правка из карточки: «исправь высоту» или сразу «высота пятнадцать». */
  const correct = (step: GuideStep, said: string): boolean => {
    const field = matchField(said, step === 'final' ? FINAL_FIELDS : ENTRANCE_FIELDS) as GuideStep | null;
    if (!field) return false;
    const stay = (patch: Partial<EntranceFacts>, words: string) => {
      withFacts(patch);
      echoRef.current = `Исправил: ${words}.`;
      setEcho(echoRef.current);
      again('ask');
      return true;
    };
    if (field === 'stepHeight') {
      const cm = parseCmSaid(said, STEP_HEIGHT_RANGE);
      if (cm != null) return stay({ stepHeightCm: cm }, `высота ступени ${cm} см`);
    }
    if (field === 'door') {
      const cm = parseCmSaid(said, DOOR_WIDTH_RANGE);
      if (cm != null) return stay({ doorWidthCm: cm }, `дверь ${cm} см`);
    }
    if (field === 'steps') {
      // «Исправь ступени» числа не несёт; «нет» в такой фразе нулём не считаем.
      const n = parseNumberRu(said) != null ? parseSteps(said) : null;
      if (n != null) return stay(n === 0 ? { steps: 0, stepHeightCm: null } : { steps: n }, stepsText(n));
    }
    edit(field, step);
    return true;
  };

  const misunderstood = () => {
    attemptsRef.current += 1;
    if (attemptsRef.current >= 2) {
      setHint('Не разобрал. Ответьте нажатием или нажмите микрофон и скажите ещё раз.');
      setPhase('idle');
      return;
    }
    setHint('Не разобрал. Повторите, пожалуйста.');
    again('retry');
  };

  /** Разобрать сказанное на текущем шаге. */
  const onSaid = (step: GuideStep, said: string, asked: RunMode) => {
    const current = formRef.current;
    const command = parseCommand(said);
    if (command === 'stop') return onClose();
    if (command === 'repeat') return again('ask');
    if (command === 'back') return back(step);
    if (command === 'skip' && step !== 'checkEntrance') return skip(step);

    const yes = parseYesNo(said);
    const seen = (key: keyof EntranceFacts) =>
      !plainRef.current && current.aiFields.has(key) && current.facts[key] != null;
    /** «Нет» на «по снимку… верно?»: значение снимаем и спрашиваем заново. */
    const denySeen = (patch: Partial<EntranceFacts>) => {
      withFacts(patch);
      echoRef.current = 'Хорошо.';
      setEcho('');
      setPlain(true);
      again('ask');
    };

    switch (step) {
      case 'category': {
        const hit = matchCategory(said);
        if (!hit) return misunderstood();
        return answerCategory(hit.category, hit.subtype);
      }
      case 'subtype': {
        const hit = matchSubtype(said, current.facts.category ?? '');
        if (!hit) return misunderstood();
        return answerSubtype(hit);
      }
      case 'name': {
        // «Нет», «нет названия», «никак» — это отказ, а не название.
        if ((yes === 'no' && said.trim().split(/\s+/).length <= 2) || /^никак/iu.test(said.trim())) return skip(step);
        const name = capital(said).slice(0, 80);
        if (!name) return misunderstood();
        return answerName(name);
      }
      case 'steps': {
        const numbered = parseNumberRu(said) != null;
        if (seen('steps') && !numbered) {
          if (yes === 'yes') return confirmSeen(step);
          if (yes === 'no') return denySeen({ steps: null });
        }
        const n = parseSteps(said);
        if (n == null) return misunderstood();
        return answerSteps(n);
      }
      case 'stepHeight':
      case 'door': {
        const key = step === 'stepHeight' ? 'stepHeightCm' : 'doorWidthCm';
        const cm = parseCmSaid(said, step === 'stepHeight' ? STEP_HEIGHT_RANGE : DOOR_WIDTH_RANGE);
        if (cm != null) return step === 'stepHeight' ? answerStepHeight(cm) : answerDoor(cm);
        if (seen(key)) {
          if (yes === 'yes') return confirmSeen(step);
          if (yes === 'no') return denySeen({ [key]: null });
        }
        return misunderstood();
      }
      case 'ramp': {
        const short = said.trim().split(/\s+/).length <= 2;
        if (seen('ramp') && short) {
          if (yes === 'yes') return confirmSeen(step);
          if (yes === 'no') return denySeen({ ramp: null });
        }
        const ramp = parseRamp(said);
        if (!ramp) return misunderstood();
        return answerRamp(ramp);
      }
      case 'checkEntrance':
      case 'final': {
        if (correct(step, said)) return;
        // Согласие принимаем только короткое: длинная фраза могла быть эхом нашего голоса или чужим разговором.
        const brief = said.trim().split(/\s+/).length <= 4;
        if (asked === 'which' && yes !== 'yes') return misunderstood();
        if ((yes === 'yes' && brief) || (/дальше|следующ/iu.test(said) && step === 'checkEntrance')) {
          if (step === 'final') return send();
          return advance(step, current, 'Вход записан.');
        }
        if (yes === 'no') {
          attemptsRef.current = 0;
          return again('which');
        }
        return misunderstood();
      }
      case 'inside': {
        const barriers = parseInsideBarriers(said);
        if (!barriers) return misunderstood();
        return answerInside(barriers.insideSteps, barriers.narrowDoors, barriers.noElevator);
      }
      case 'toilet': {
        if (yes == null) return misunderstood();
        return answerToilet(yes === 'yes');
      }
      case 'toiletAccess': {
        const access = parseToiletAccess(said);
        if (!access) return misunderstood();
        return answerToiletAccess(access);
      }
      default:
        return undefined;
    }
  };

  /** Один круг: сказать вопрос, выслушать ответ, разобрать. */
  const run = async (step: GuideStep, mode: RunMode) => {
    const seq = ++seqRef.current;
    voice.stop();
    const current = formRef.current;
    const ask = promptOf(step, current, plainRef.current);
    const whichWords = step === 'final' ? WHICH_FINAL : WHICH_ENTRANCE;
    const words =
      mode === 'which'
        ? whichWords
        : mode === 'retry'
          ? 'Не разобрал. Повторите, пожалуйста.'
          : [echoRef.current, ask.say ?? ask.ask].filter(Boolean).join(' ');
    echoRef.current = '';
    let spoken = '';
    if (mode !== 'listen' && !mutedRef.current && voice.canSpeak) {
      setPhase('speaking');
      spoken = aloud(words);
      await voice.speak(spoken);
      if (seq !== seqRef.current) return;
    }
    if (!ask.listen || micOffRef.current) {
      setPhase('idle');
      return;
    }
    setPhase('listening');
    setHeard('');
    const hear = () =>
      voice.listen((text) => {
        if (seq === seqRef.current) setHeard(text);
      });
    let answer = await hear();
    if (seq !== seqRef.current) return;
    // Микрофон поймал хвост нашей же фразы: слушаем ещё раз, а не отвечаем сами себе.
    if (answer.text && spoken && isEcho(answer.text, spoken)) {
      setHeard('');
      answer = await hear();
      if (seq !== seqRef.current) return;
      if (answer.text && isEcho(answer.text, spoken)) answer = { ...answer, text: null };
    }
    if (answer.denied) {
      setMicOff(true);
      setPhase('idle');
      setHint('Микрофон недоступен. Проверьте разрешение микрофона и диктовку в настройках телефона. Пока отвечайте нажатием.');
      return;
    }
    // Браузер принял вызов, но слушать не начал (встроенные браузеры): после двух раз перестаём ждать.
    if (answer.started === false && !answer.text) {
      deafRef.current += 1;
      if (deafRef.current >= 2) {
        setMicOff(true);
        setPhase('idle');
        setHint('Здесь распознавание речи не работает. Отвечайте нажатием, вопросы остаются голосом.');
        return;
      }
    } else if (answer.text) {
      deafRef.current = 0;
    }
    if (!answer.text) {
      // Молчание согласием не считаем: ждём нажатия.
      setPhase('idle');
      setHint('Не услышал ответа. Нажмите микрофон, когда будете готовы, или ответьте нажатием.');
      return;
    }
    setHeard(answer.text);
    setPhase('idle');
    onSaid(step, answer.text, mode);
  };

  const runRef = useRef(run);
  useEffect(() => {
    runRef.current = run;
  });

  useEffect(() => {
    if (waiting) return;
    const mode = modeRef.current;
    modeRef.current = 'ask';
    void runRef.current(shown, mode);
  }, [shown, runKey, waiting]);

  useEffect(() => {
    onSection(SECTION[shown]);
    // Раздел меняется вместе с шагом; сам обработчик от рендера к рендеру новый.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown]);

  // Отправка не прошла: говорим об этом голосом, карточка остаётся.
  useEffect(() => {
    if (sendError && !mutedRef.current) void voice.speak(aloud(`Не получилось отправить. ${sendError}`));
  }, [sendError, voice]);

  // Лист закрыт: помощник замолкает и перестаёт слушать.
  useEffect(
    () => () => {
      seqRef.current += 1;
      voice.stop();
    },
    [voice],
  );

  const micTap = () => {
    if (phase === 'listening') {
      seqRef.current += 1;
      voice.stop();
      setPhase('idle');
      return;
    }
    // Нажатие — жест: им же можно снова попросить микрофон.
    if (micOff && voice.canHear) setMicOff(false);
    micOffRef.current = false;
    setHint('');
    again(which ? 'which' : 'listen');
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    mutedRef.current = next;
    if (next && phase === 'speaking') again('listen');
  };

  const submitTyped = (event: FormEvent) => {
    event.preventDefault();
    const text = typed.trim();
    if (!text) return;
    if (shown === 'name') return answerName(capital(text).slice(0, 80));
    if (shown === 'stepHeight' || shown === 'door') {
      const cm = parseCmSaid(text, shown === 'stepHeight' ? STEP_HEIGHT_RANGE : DOOR_WIDTH_RANGE);
      if (cm == null) return setHint('Нужно число в сантиметрах.');
      return shown === 'stepHeight' ? answerStepHeight(cm) : answerDoor(cm);
    }
    return undefined;
  };

  // ---- Что на экране ----

  const visible = ORDER.filter((step) => step === shown || applies(step, form));
  const position = visible.indexOf(shown) + 1;
  const { facts, amenities } = form;
  const seenNow = (key: keyof EntranceFacts) => !plain && form.aiFields.has(key) && facts[key] != null;
  const stateLabel = sending
    ? 'Отправляю…'
    : waiting
      ? 'Смотрю снимок…'
      : phase === 'speaking'
        ? 'Говорю…'
        : phase === 'listening'
          ? 'Слушаю…'
          : 'Жду ответа';

  const row = (label: string, value: ReactNode, field?: GuideStep) => (
    <li key={label}>
      {field ? (
        <button type="button" onClick={() => edit(field, shown)} aria-label={`${label}: изменить`}>
          <span>{label}</span>
          <b>{value}</b>
          <Pencil size={15} aria-hidden="true" />
        </button>
      ) : (
        <div>
          <span>{label}</span>
          <b>{value}</b>
        </div>
      )}
    </li>
  );

  const lightRow = form.status
    ? row(
        'Метка',
        <>
          <i className={`vg-dot is-${form.status}`} aria-hidden="true" />
          {capital(STATUS_SAY[form.status])}
          {form.statusReason && <small>{form.statusReason}</small>}
        </>,
      )
    : null;

  const entranceRows = [
    row('Ступени', facts.steps != null ? stepsText(facts.steps) : 'не указаны', 'steps'),
    (facts.steps ?? 0) > 0
      ? row('Высота ступени', facts.stepHeightCm != null ? `${facts.stepHeightCm} см` : 'не измерена', 'stepHeight')
      : null,
    row('Ширина двери', facts.doorWidthCm != null ? `${facts.doorWidthCm} см` : 'не измерена', 'door'),
    row('Пандус', facts.ramp ? RAMP_ROW[facts.ramp] : 'не указан', 'ramp'),
    lightRow,
  ];

  const inside = insideList(amenities);
  const finalRows = [
    row('Место', facts.subtype ?? CATEGORIES.find((c) => c.slug === facts.category)?.ru ?? 'не выбрано', 'category'),
    row('Название', facts.name.trim() || 'без названия', 'name'),
    form.address.trim() ? row('Адрес', form.address.trim()) : null,
    row('Вход', entranceList(form).join(', ') || 'не указан', 'checkEntrance'),
    lightRow,
    row('В здании', inside.length > 0 ? inside.join(', ') : 'ничего не мешает', 'inside'),
    row('Туалет', toiletText(amenities), 'toilet'),
  ];

  const confirmChip = (step: GuideStep) => (
    <button type="button" className="is-yes" onClick={() => confirmSeen(step)}>
      <Check size={16} aria-hidden="true" /> Верно
    </button>
  );

  let answers: ReactNode = null;
  if (shown === 'photo') {
    answers = (
      <button type="button" className="nf-btn is-work" onClick={onTakePhoto}>
        <Camera size={18} aria-hidden="true" /> Камера
      </button>
    );
  } else if (shown === 'category') {
    answers = (
      <div className="nf-chips vg-chips" role="group" aria-label="Категория">
        {CATEGORIES.map((c) => (
          <button key={c.slug} type="button" aria-pressed={c.slug === facts.category} onClick={() => answerCategory(c.slug, null)}>
            {c.ru}
          </button>
        ))}
      </div>
    );
  } else if (shown === 'subtype') {
    answers = (
      <div className="nf-chips vg-chips" role="group" aria-label="Тип объекта">
        {(SUBTYPES[facts.category ?? ''] ?? []).map((t) => (
          <button key={t} type="button" aria-pressed={t === facts.subtype} onClick={() => answerSubtype(t)}>
            {t}
          </button>
        ))}
      </div>
    );
  } else if (shown === 'name' || shown === 'stepHeight' || shown === 'door') {
    const numeric = shown !== 'name';
    answers = (
      <form className="vg-type" onSubmit={submitTyped}>
        {numeric && seenNow(shown === 'stepHeight' ? 'stepHeightCm' : 'doorWidthCm') && (
          <div className="nf-chips vg-chips">{confirmChip(shown)}</div>
        )}
        <input
          className="nf-input"
          aria-label={numeric ? 'Сантиметры' : 'Название'}
          placeholder={numeric ? 'или введите число' : 'или напишите название'}
          inputMode={numeric ? 'numeric' : 'text'}
          autoComplete="off"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
        />
        <button type="submit" className="nf-btn is-work" disabled={!typed.trim()}>
          Готово
        </button>
      </form>
    );
  } else if (shown === 'steps') {
    answers = (
      <div className="nf-chips vg-chips" role="group" aria-label="Ступени">
        {seenNow('steps') && confirmChip('steps')}
        {[0, 1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" aria-pressed={!seenNow('steps') && facts.steps === n} onClick={() => answerSteps(n)}>
            {n === 0 ? 'Нет' : n}
          </button>
        ))}
      </div>
    );
  } else if (shown === 'ramp') {
    answers = (
      <div className="nf-chips vg-chips" role="group" aria-label="Пандус">
        {seenNow('ramp') && confirmChip('ramp')}
        {RAMP_CHIPS.map(([value, label]) => (
          <button key={value} type="button" aria-pressed={!seenNow('ramp') && facts.ramp === value} onClick={() => answerRamp(value)}>
            {label}
          </button>
        ))}
      </div>
    );
  } else if (shown === 'inside') {
    const picked = {
      insideSteps: amenities.insideSteps === 'yes',
      narrowDoors: amenities.insideDoorsWide === 'no',
      noElevator: amenities.elevator === 'no',
    };
    const toggle = (key: keyof typeof picked) => {
      const next = { ...picked, [key]: !picked[key] };
      withAmenity({
        insideSteps: next.insideSteps ? 'yes' : 'unknown',
        insideDoorsWide: next.narrowDoors ? 'no' : 'unknown',
        elevator: next.noElevator ? 'no' : amenities.elevator === 'no' ? 'unknown' : amenities.elevator,
      });
    };
    answers = (
      <>
        <div className="nf-chips vg-chips" role="group" aria-label="Что мешает в здании">
          <button type="button" aria-pressed={picked.insideSteps} onClick={() => toggle('insideSteps')}>
            Ступени внутри
          </button>
          <button type="button" aria-pressed={picked.narrowDoors} onClick={() => toggle('narrowDoors')}>
            Двери уже 75 см
          </button>
          <button type="button" aria-pressed={picked.noElevator} onClick={() => toggle('noElevator')}>
            Нет лифта
          </button>
        </div>
        <button
          type="button"
          className="nf-btn is-work vg-done"
          onClick={() => answerInside(picked.insideSteps, picked.narrowDoors, picked.noElevator)}
        >
          {inside.length > 0 ? 'Готово' : 'Ничего не мешает'}
        </button>
      </>
    );
  } else if (shown === 'toilet') {
    answers = (
      <div className="nf-chips vg-chips" role="group" aria-label="Туалет">
        <button type="button" aria-pressed={amenities.toilet === 'yes'} onClick={() => answerToilet(true)}>
          Есть
        </button>
        <button type="button" aria-pressed={amenities.toilet === 'no'} onClick={() => answerToilet(false)}>
          Нет
        </button>
      </div>
    );
  } else if (shown === 'toiletAccess') {
    answers = (
      <div className="nf-chips vg-chips" role="group" aria-label="Доступен на коляске">
        {(
          [
            ['yes', 'Да'],
            ['partial', 'Частично'],
            ['no', 'Нет'],
          ] as const
        ).map(([value, label]) => (
          <button key={value} type="button" aria-pressed={amenities.toiletAccessible === value} onClick={() => answerToiletAccess(value)}>
            {label}
          </button>
        ))}
      </div>
    );
  } else if (checkpoint) {
    answers = <ul className="vg-card">{shown === 'final' ? finalRows : entranceRows}</ul>;
  }

  const mic = !micOff || voice.canHear ? (
    <button
      type="button"
      className={`vg-mic${phase === 'listening' ? ' is-on' : ''}`}
      aria-label={phase === 'listening' ? 'Остановить запись' : 'Ответить голосом'}
      aria-pressed={phase === 'listening'}
      disabled={sending || waiting || shown === 'photo'}
      onClick={micTap}
    >
      {phase === 'listening' ? <Square size={20} aria-hidden="true" /> : <Mic size={24} aria-hidden="true" />}
    </button>
  ) : (
    <span className="vg-mic is-none" aria-hidden="true" />
  );

  return (
    <section className={`vg is-${phase}${checkpoint ? ' is-check' : ''}`} aria-label="Помощник ведёт голосом">
      <div className="vg-head">
        <span className="vg-state">
          <BrandMark size={16} />
          {stateLabel}
        </span>
        <span className="vg-count">
          {position} из {visible.length}
        </span>
        {voice.canSpeak && (
          <button type="button" aria-label={muted ? 'Включить голос' : 'Выключить голос'} aria-pressed={muted} onClick={toggleMute}>
            {muted ? <VolumeX size={18} aria-hidden="true" /> : <Volume2 size={18} aria-hidden="true" />}
          </button>
        )}
        <button type="button" aria-label="Заполню сам" onClick={onClose}>
          <X size={20} aria-hidden="true" />
        </button>
      </div>
      <div className="vg-progress" aria-hidden="true">
        <i style={{ width: `${Math.round((position / visible.length) * 100)}%` }} />
      </div>

      <div className="vg-body">
        {echo && (
          <p className="vg-echo">
            <Check size={15} aria-hidden="true" /> {echo}
          </p>
        )}
        <p
          className="vg-ask"
          ref={askRef}
          tabIndex={-1}
          // Голос уже читает вопрос: экранный диктор повторяет его только если голос выключен.
          aria-live={muted || !voice.canSpeak ? 'polite' : 'off'}
        >
          {which ? 'Что поправить? Нажмите строку или назовите её.' : prompt.ask}
        </p>
        {answers}
        {heard && <p className="vg-heard">«{heard}»</p>}
        {hint && !sendError && <p className="vg-hint">{hint}</p>}
        {micOff && !voice.canHear && shown !== 'photo' && (
          <p className="vg-hint">Этот браузер не слышит голос. Отвечайте нажатием.</p>
        )}
        {sendError && (
          <p className="vg-hint is-error" role="alert">
            {sendError}
          </p>
        )}
      </div>

      <div className="vg-foot">
        {checkpoint ? (
          <>
            <button type="button" className="nf-btn is-ghost" disabled={sending} onClick={() => again('which')}>
              Изменить
            </button>
            {mic}
            <button
              type="button"
              className={`nf-btn ${shown === 'final' ? 'is-final' : 'is-work'}`}
              disabled={sending || waiting}
              aria-busy={sending}
              onClick={() => (shown === 'final' ? send() : advance(shown, formRef.current, 'Вход записан.'))}
            >
              <Check size={18} aria-hidden="true" />
              {shown === 'final' ? (sending ? 'Отправляю…' : sendError ? 'Повторить' : 'Отправить') : 'Верно'}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="vg-side"
              disabled={!canBack || shown === 'photo'}
              onClick={() => back(shown)}
            >
              <ChevronLeft size={18} aria-hidden="true" /> Назад
            </button>
            {mic}
            <button type="button" className="vg-side is-skip" disabled={shown === 'photo'} onClick={() => skip(shown)}>
              Пропустить
            </button>
          </>
        )}
      </div>
    </section>
  );
}
