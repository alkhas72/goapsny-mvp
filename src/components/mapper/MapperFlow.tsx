import {
  Camera,
  Check,
  ChevronDown,
  CloudOff,
  Image as ImageIcon,
  Minus,
  Plus,
  Sparkles,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { askAssistantV1, AssistantV1Proposal, fetchLiveToken } from '../../services/assistantApi';
import type { LiveMeasure, startLive } from '../../services/geminiLive';
import type { RampType, ToiletAccessible } from '../../shared/index';
import { CATEGORIES } from '../../shared/index';
import type { AddressGuess, LatLng } from '../../services/placeAddress';
import {
  ADDRESS_MAX,
  submitMapperPlace,
  type SubmitMapperPlaceInput,
  type SubmitMapperPlaceResult,
  moreAnswers,
} from '../../services/submit-mapper-place';
import { canWait, getMapperOutbox, isOffline, outboxReason, type MapperOutbox, type OutboxReason } from '../../services/mapper-outbox';
import { SubmitPlaceError } from '../../services/submit-place';
import { getBrowserLocation } from '../../utils/location';
import { holdPhotoInMemory, prepareFacadePhoto } from '../../utils/photo';
import { MapLibreMap } from '../map/MapLibreMap';
import {
  DOOR_WIDTH_RANGE,
  doorWideOf,
  EMPTY_AMENITIES,
  EMPTY_FACTS,
  ENTRANCE_NOTE_MAX,
  factsFromDraft,
  MAX_TOILET_PHOTOS,
  mergeNotes,
  parseCm,
  STEP_HEIGHT_RANGE,
  stepHighOf,
  SUBTYPES,
  suggestStatus,
  TOILET_NOTE_MAX,
  type Amenities,
  type EntranceFacts,
  type YesNoUnknown,
} from './assistant';
import { Companion, type CompanionHandle } from './Companion';
import { appendDay, type DayEntry } from './dayLog';
import { cloudEyes, type AssistantEyes } from './eyes';
import { LivePanel, type LivePanelHandle, type LiveStepId } from './LivePanel';
import { PhotoCells, PhotoViewer, type ShotPhoto } from './PhotoGallery';
import { keptText, sendErrorText } from './sendError';

interface MapperFlowProps {
  theme: 'light' | 'dark';
  /** Fallback point when the phone gives no location: the map centre. */
  getCenter: () => { lat: number; lng: number } | null;
  eyes?: AssistantEyes;
  /** Отправка на сервер; подменяется в тестах. */
  submit?: (input: SubmitMapperPlaceInput) => Promise<SubmitMapperPlaceResult>;
  /**
   * Кто вошёл (auth.uid()). С ним объект при сбое связи остаётся на устройстве
   * и уходит позже; без него отказ просто показывается на экране.
   */
  ownerId?: string | null;
  /**
   * Координатору, администратору и владельцу в этих же шагах доступен
   * разговор с помощником через камеру и голос.
   */
  canLive?: boolean;
  /** Швы помощника; подменяются в тестах. */
  ask?: typeof askAssistantV1;
  liveToken?: typeof fetchLiveToken;
  liveStart?: typeof startLive;
  /** Отложенная отправка; подменяется в тестах. */
  outbox?: Pick<MapperOutbox, 'add'>;
  /** Предполагаемый адрес по точке; подменяется в тестах. */
  guessAddress?: (point: LatLng) => Promise<AddressGuess | null>;
  onClose: () => void;
  onSaved: (entries: DayEntry[]) => void;
  onOpenDay: () => void;
  onAnother: () => void;
}

/** Помощник волонтёров: один на всё приложение. */
const DEFAULT_EYES = cloudEyes();

/** Адрес по точке считается из файла плиток; модуль подгружается, когда точка поставлена. */
const guessOwnAddress = (point: LatLng) => import('../../services/placeAddress').then((m) => m.guessAddress(point));

/** Пока человек двигает пин, адрес не пересчитываем на каждое движение. */
const ADDRESS_PAUSE_MS = 350;

/** Сколько фото несёт карточка: вход и до четырёх дополнительных (слово Алхаса 30.11). */
const MAX_PHOTOS = 5;

const RAMP_LABEL: Record<RampType, string> = {
  none: 'Нет',
  permanent: 'Постоянный',
  portable_available: 'Приставной, на месте',
  portable_on_request: 'Приставной, по просьбе',
  lift: 'Подъёмник',
};

const STATUS_CARD = {
  green: { title: 'Доступно', short: 'Доступно', text: 'вход без барьеров' },
  yellow: { title: 'Частично', short: 'Частично', text: 'въезд есть, но с ограничениями' },
  red: { title: 'Недоступно', short: 'Нет', text: 'входная группа недоступна' },
} as const;

type Light = keyof typeof STATUS_CARD;

/** Что сказать, когда помощник не разобрал снимок или не ответил: это подсказка, не запрет. */
const SAY_BLIND = 'По снимку вход не разобрать. Заполните сами или снимите ещё раз, отправить можно и так.';
const SAY_FAILED = 'Не получилось разобрать снимок. Заполните поля сами, отправить можно и так.';
const SAY_FILLED = 'Заполнил по снимку. Проверьте и поправьте, что не так.';
const SAY_CATEGORY = 'Выберите, что это за место, и карточка уйдёт.';

function AiMark({ on, short = false }: { on: boolean; short?: boolean }) {
  if (!on) return null;
  // В узкой подписи замера слово не помещается: остаётся значок.
  if (short) return <Sparkles className="ai-mark" size={14} aria-label="по фото" />;
  return <em className="nf-tag is-ai">по фото</em>;
}

const YES_NO: [YesNoUnknown, string][] = [
  ['yes', 'Да'],
  ['no', 'Нет'],
];

/**
 * Отметка без обязательного ответа: ничего не выбрано — «не знаю», шаг
 * пропускается. Повторное нажатие снимает ответ.
 */
function Pick<T extends string>({
  value,
  onChange,
  label,
  options,
  none,
}: {
  value: T;
  onChange: (v: T) => void;
  label: string;
  options: [T, string][];
  /** Значение «ничего не выбрано». */
  none: T;
}) {
  return (
    <div className="nf-seg" role="group" aria-label={label}>
      {options.map(([v, t]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(value === v ? none : v)}>
          {t}
        </button>
      ))}
    </div>
  );
}

/** Скрытое поле выбора снимка: камера, галерея или фото туалета. */
function PhotoInput({
  ref,
  take,
  capture,
  multiple,
}: {
  ref: RefObject<HTMLInputElement | null>;
  take: (files: FileList | null) => Promise<void>;
  capture?: 'environment';
  multiple?: boolean;
}) {
  return (
    <input
      ref={ref}
      type="file"
      accept="image/*"
      hidden
      capture={capture}
      multiple={multiple}
      onChange={(e) => {
        const input = e.target;
        // Поле очищаем после чтения: до него файл должен оставаться живым.
        void take(input.files).finally(() => {
          input.value = '';
        });
      }}
    />
  );
}

/**
 * «Новый объект»: один экран вместо пяти окон (решение 27.11). Снимок входа
 * закреплён сверху. Первым полем под ним человек выбирает, что это за место:
 * по снимку помощник называет только факты входа (решение 28.11) и ставит их
 * в поля с пометкой «по фото». Внизу строка помощника и одна кнопка отправки.
 * Программа минимум: одно фото входа. Неудачный кадр или пустое название
 * отправку не блокируют: помощник говорит об этом строкой, цвет метки
 * предлагается по данным входа, пока человек не выбрал сам.
 * «Туалет и удобства» свёрнуты и раскрываются по желанию.
 */
/** Заголовок раздела экрана «Новый объект»: номер и имя (слово Алхаса 30.11). */
function Section({ n, title, headRef, flash }: { n: number; title: string; headRef?: React.Ref<HTMLHeadingElement>; flash?: boolean }) {
  return (
    <h2 ref={headRef} className={`nf-sec${flash ? ' is-live-flash' : ''}`}>
      <b aria-hidden="true">{n}</b>
      {title}
    </h2>
  );
}

export function MapperFlow({
  theme,
  getCenter,
  eyes = DEFAULT_EYES,
  submit = submitMapperPlace,
  ownerId = null,
  canLive = false,
  ask,
  liveToken,
  liveStart,
  outbox,
  guessAddress = guessOwnAddress,
  onClose,
  onSaved,
  onOpenDay,
  onAnother,
}: MapperFlowProps) {
  const [comfortOpen, setComfortOpen] = useState(false);
  // Отправку остановило только отсутствие категории: подсказка у поля.
  const [needCategory, setNeedCategory] = useState(false);
  // Категория выбрана, но человек открыл список, чтобы её сменить.
  const [catOpen, setCatOpen] = useState(false);
  // Замечание о входе, которое не ложится в поля: «справа труба у порога».
  const [entranceNote, setEntranceNote] = useState('');
  const [entranceNoteAi, setEntranceNoteAi] = useState(false);
  // Адрес: карта предлагает его по точке, пока человек не написал свой.
  const [address, setAddress] = useState('');
  const [addressByMap, setAddressByMap] = useState(false);
  // Адрес написал человек или назвал помощнику: карта его больше не трогает.
  const addressOwn = useRef(false);
  const [photos, setPhotos] = useState<ShotPhoto[]>([]);
  // Какое фото открыто на весь экран; null — просмотр закрыт.
  const [viewing, setViewing] = useState<number | null>(null);
  const [point, setPoint] = useState<{ lat: number; lng: number } | null>(null);
  const [looking, setLooking] = useState(false);
  const [aiFields, setAiFields] = useState<Set<keyof EntranceFacts>>(() => new Set());
  const [facts, setFacts] = useState<EntranceFacts>(EMPTY_FACTS);
  const [light, setLight] = useState<Light | null>(null);
  const [saved, setSaved] = useState<DayEntry[] | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  // Объект не ушёл, но сохранён на устройстве: причина, по которой он ждёт.
  const [kept, setKept] = useState<OutboxReason | null>(null);
  // Сантиметры держим текстом, пока человек печатает; в факты идёт число.
  const [stepText, setStepText] = useState('');
  const [doorText, setDoorText] = useState('');
  const [amenities, setAmenities] = useState<Amenities>(EMPTY_AMENITIES);
  const [toiletPhotos, setToiletPhotos] = useState<{ file: File; url: string }[]>([]);
  const [noteByAi, setNoteByAi] = useState(false);
  // Отметки о туалете, которые помощник поставил по фото туалета.
  const [aiComfort, setAiComfort] = useState<Set<'toiletAccessible' | 'handWash'>>(() => new Set());
  const [describing, setDescribing] = useState(false);
  // Карточка ушла, а фото туалета сервер не взял: говорим об этом прямо.
  const [toiletLost, setToiletLost] = useState(false);
  // То же с замечанием о входе: база без миграции 30.11 его не принимает.
  const [noteLost, setNoteLost] = useState(false);
  // И с дополнительными фото: сколько из снятых не легло в карточку.
  const [photosLost, setPhotosLost] = useState(0);
  const [addressLost, setAddressLost] = useState(false);
  const [moreLost, setMoreLost] = useState(false);
  const cameraRef = useRef<HTMLInputElement | null>(null);
  const galleryRef = useRef<HTMLInputElement | null>(null);
  const toiletRef = useRef<HTMLInputElement | null>(null);
  const photoUrls = useRef<string[]>([]);
  const toiletUrls = useRef<string[]>([]);
  // Откуда человек брал фото в последний раз: следующая ячейка открывает то же.
  const sourceRef = useRef<'camera' | 'gallery'>('camera');
  // Номер чтения фото входа: ответ на уже убранный снимок не применяется.
  const lookSeq = useRef(0);
  // Последний текст описания: ответ помощника не должен затереть слова человека.
  const noteRef = useRef('');
  const liveRef = useRef<LivePanelHandle | null>(null);
  const companionRef = useRef<CompanionHandle | null>(null);
  const whatRef = useRef<HTMLElement | null>(null);
  // Заголовок раздела 2: после первого фото экран сам едет к нему.
  const placeHeadRef = useRef<HTMLHeadingElement | null>(null);
  const entranceHeadRef = useRef<HTMLHeadingElement | null>(null);
  const insideHeadRef = useRef<HTMLHeadingElement | null>(null);
  const comfortHeadRef = useRef<HTMLButtonElement | null>(null);
  const [liveFlash, setLiveFlash] = useState<LiveStepId | null>(null);
  // Анкета на сейчас: ответ помощника на снимок не затирает уже заполненное.
  const factsRef = useRef<EntranceFacts>(EMPTY_FACTS);
  const amenitiesRef = useRef<Amenities>(EMPTY_AMENITIES);
  // Что человек назвал помощнику словами или в разговоре с камерой: это
  // важнее того, что помощник прочтёт по фото входа.
  const toldRef = useRef<Partial<EntranceFacts>>({});
  // Поля, которые помощник увидел в разговоре с камерой: отметка остаётся.
  const liveSeenRef = useRef<Set<keyof EntranceFacts>>(new Set());
  useEffect(() => {
    noteRef.current = amenities.toiletNote;
    amenitiesRef.current = amenities;
  }, [amenities]);
  useEffect(() => {
    factsRef.current = facts;
  }, [facts]);

  // Точка поставлена или пин сдвинут: карта предлагает адрес этого места.
  useEffect(() => {
    if (!point || addressOwn.current) return;
    let alive = true;
    const timer = setTimeout(() => {
      guessAddress(point)
        .then((guess) => {
          if (!alive || addressOwn.current) return;
          setAddress(guess?.text.slice(0, ADDRESS_MAX) ?? '');
          setAddressByMap(!!guess);
        })
        .catch(() => undefined);
    }, ADDRESS_PAUSE_MS);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [point, guessAddress]);

  const suggestion = useMemo(() => suggestStatus(facts), [facts]);
  // Цвет метки идёт за данными входа, пока человек не выбрал сам.
  const chosen: Light | null = photos.length > 0 ? (light ?? suggestion.status) : light;
  const done = saved != null || kept != null;
  const category = CATEGORIES.find((c) => c.slug === facts.category) ?? null;

  useEffect(
    () => () => {
      photoUrls.current.forEach((url) => URL.revokeObjectURL(url));
      toiletUrls.current.forEach((url) => URL.revokeObjectURL(url));
    },
    [],
  );

  const set = (patch: Partial<EntranceFacts>) => {
    setFacts((f) => ({ ...f, ...patch }));
    setAiFields((prev) => {
      const next = new Set(prev);
      (Object.keys(patch) as (keyof EntranceFacts)[]).forEach((k) => next.delete(k));
      return next;
    });
    (Object.keys(patch) as (keyof EntranceFacts)[]).forEach((k) => liveSeenRef.current.delete(k));
    // Человек поправил названное помощнику: дальше держим его правку.
    const told = toldRef.current;
    const kept = Object.fromEntries(Object.entries(patch).filter(([k]) => k in told));
    if (Object.keys(kept).length > 0) toldRef.current = { ...told, ...kept };
  };

  /** Поля входа, названные помощнику. `seen`: помощник увидел их сам, через камеру. */
  const tell = (patch: Partial<EntranceFacts>, seen: boolean) => {
    if (Object.keys(patch).length === 0) return;
    toldRef.current = { ...toldRef.current, ...patch };
    set(patch);
    if (patch.stepHeightCm != null) setStepText(String(patch.stepHeightCm));
    if (patch.doorWidthCm != null) setDoorText(String(patch.doorWidthCm));
    if (!seen) return;
    const keys = Object.keys(patch) as (keyof EntranceFacts)[];
    keys.forEach((k) => liveSeenRef.current.add(k));
    setAiFields((prev) => new Set([...prev, ...keys]));
  };

  /** Помощник предложил поля со слов человека; замечания вне полей идут в «Замечание о входе». */
  const applyAnswer = (proposals: AssistantV1Proposal[], notes: string[]) => {
    const patch: Record<string, string | number> = {};
    for (const p of proposals) patch[p.field] = p.value;
    const text = (key: string) => (typeof patch[key] === 'string' ? (patch[key] as string) : null);
    const whole = (key: string) => (typeof patch[key] === 'number' ? (patch[key] as number) : null);

    const entrance: Partial<EntranceFacts> = {};
    const name = text('name');
    if (name) entrance.name = name;
    const wantedCategory = text('category');
    if (wantedCategory && CATEGORIES.some((c) => c.slug === wantedCategory)) {
      entrance.category = wantedCategory;
      // Тип объекта принадлежит категории: со сменой категории он сбрасывается.
      if (wantedCategory !== facts.category) entrance.subtype = null;
      setNeedCategory(false);
      setCatOpen(false);
    }
    const scope = entrance.category ?? facts.category;
    const subtype = text('subtype');
    if (subtype && scope && (SUBTYPES[scope] ?? []).includes(subtype)) entrance.subtype = subtype;
    const steps = whole('steps');
    if (steps != null) entrance.steps = steps;
    const stepHeight = whole('step_height_cm');
    if (stepHeight != null) entrance.stepHeightCm = stepHeight;
    const doorWidth = whole('door_width_cm');
    if (doorWidth != null) entrance.doorWidthCm = doorWidth;
    const ramp = text('ramp');
    if (ramp && ramp in RAMP_LABEL) entrance.ramp = ramp as RampType;
    tell(entrance, false);

    if (notes.length > 0) {
      setEntranceNote((current) => mergeNotes(current, notes));
      setEntranceNoteAi(false);
    }

    const said = text('address')?.trim();
    if (said) {
      addressOwn.current = true;
      setAddress(said.slice(0, ADDRESS_MAX));
      setAddressByMap(false);
    }

    const yesNo = (key: string) => (patch[key] === 'yes' || patch[key] === 'no' ? (patch[key] as 'yes' | 'no') : null);
    const comfort: Partial<Amenities> = {};
    const toilet = yesNo('toilet');
    if (toilet) comfort.toilet = toilet;
    const access = patch.toilet_accessible;
    if (access === 'yes' || access === 'partial' || access === 'no') comfort.toiletAccessible = access;
    const toiletNote = text('toilet_note');
    if (toiletNote) comfort.toiletNote = toiletNote.slice(0, TOILET_NOTE_MAX);
    const handWash = yesNo('hand_wash');
    if (handWash) comfort.handWash = handWash;
    const parking = yesNo('accessible_parking');
    if (parking) comfort.accessibleParking = parking;
    const elevator = yesNo('elevator');
    if (elevator) comfort.elevator = elevator;
    // Про доступность или описание туалета говорят, когда туалет есть.
    if ((comfort.toiletAccessible || comfort.toiletNote) && !comfort.toilet) comfort.toilet = 'yes';
    if (Object.keys(comfort).length === 0) return;
    if (comfort.toiletNote) setNoteByAi(false);
    // Названное словами уже не «по фото».
    setAiComfort((prev) => {
      const next = new Set(prev);
      if (comfort.toiletAccessible) next.delete('toiletAccessible');
      if (comfort.handWash) next.delete('handWash');
      return next;
    });
    setAmenities((a) => ({ ...a, ...comfort }));
    // Записанное помощником должно быть видно: блок раскрывается.
    setComfortOpen(true);
  };

  /** Цифры, которые помощник записал в разговоре с камерой. */
  const applyLive = (measure: LiveMeasure) => {
    const entrance: Partial<EntranceFacts> = {};
    if (measure.name) entrance.name = measure.name;
    if (measure.category) {
      entrance.category = measure.category;
      if (factsRef.current.category !== measure.category) entrance.subtype = null;
      setNeedCategory(false);
      setCatOpen(false);
    }
    if (measure.steps != null) entrance.steps = measure.steps;
    if (measure.stepHeightCm != null) entrance.stepHeightCm = measure.stepHeightCm;
    if (measure.doorWidthCm != null) entrance.doorWidthCm = measure.doorWidthCm;
    if (measure.ramp) entrance.ramp = measure.ramp;
    tell(entrance, true);
    if (measure.note) {
      setEntranceNote((current) => mergeNotes(current, [measure.note!]));
      setEntranceNoteAi(true);
    }
    const nextAmenities: Partial<Amenities> = {};
    if (measure.elevator) nextAmenities.elevator = measure.elevator;
    if (measure.accessibleParking) nextAmenities.accessibleParking = measure.accessibleParking;
    if (measure.insideSteps) nextAmenities.insideSteps = measure.insideSteps;
    if (measure.insideDoorsWide) nextAmenities.insideDoorsWide = measure.insideDoorsWide;
    if (measure.toilet) nextAmenities.toilet = measure.toilet;
    if (measure.toiletAccessible) nextAmenities.toiletAccessible = measure.toiletAccessible;
    if (measure.toiletGrabBars) nextAmenities.toiletGrabBars = measure.toiletGrabBars;
    if (measure.toiletDoorWide) nextAmenities.toiletDoorWide = measure.toiletDoorWide;
    if (measure.handWash) nextAmenities.handWash = measure.handWash;
    if (measure.toiletNote) nextAmenities.toiletNote = measure.toiletNote;
    if (Object.keys(nextAmenities).length > 0) {
      setAmenities((cur) => ({ ...cur, ...nextAmenities }));
      if (
        measure.toilet ||
        measure.toiletAccessible ||
        measure.toiletGrabBars ||
        measure.toiletDoorWide ||
        measure.handWash ||
        measure.toiletNote
      ) {
        setComfortOpen(true);
      }
    }
    // Автопродвижение анкеты вниз по сценарию: как только шаг зафиксирован, едем к следующему.
    const hasToilet = Boolean(
      measure.toilet || measure.toiletAccessible || measure.toiletGrabBars || measure.toiletDoorWide || measure.handWash || measure.toiletNote,
    );
    const hasInside = Boolean(
      measure.elevator || measure.accessibleParking || measure.insideSteps || measure.insideDoorsWide,
    );
    const hasEntrance =
      measure.steps != null || measure.stepHeightCm != null || measure.doorWidthCm != null || Boolean(measure.ramp);
    const hasPlace = Boolean(measure.name || measure.category);

    const filledStep: LiveStepId | null = hasToilet
      ? 'toilet'
      : hasInside
        ? 'inside'
        : hasEntrance
          ? 'entrance'
          : hasPlace
            ? 'place'
            : null;
    if (filledStep) {
      setLiveFlash(filledStep);
      setTimeout(() => setLiveFlash((cur) => (cur === filledStep ? null : cur)), 1400);
    }
    // Сначала даём глазу увидеть зафиксированный шаг (700 мс), затем плавно едем к следующему.
    const nextTarget = hasToilet
      ? comfortHeadRef.current
      : hasInside
        ? comfortHeadRef.current
        : hasEntrance
          ? insideHeadRef.current
          : hasPlace
            ? entranceHeadRef.current
            : null;
    if (nextTarget) {
      setTimeout(() => nextTarget.scrollIntoView?.({ block: 'start', behavior: 'smooth' }), 700);
    }
  };

  const addLiveFrame = (file: File) => {
    setPhotos((p) => {
      if (p.length >= MAX_PHOTOS) return p;
      const url = URL.createObjectURL(file);
      photoUrls.current.push(url);
      return [...p, { file, url }];
    });
    getBrowserLocation()
      .then((at) => setPoint((now) => now ?? at))
      .catch(() => setPoint((now) => now ?? getCenter()));
  };

  /** Что сейчас в анкете: помощник видит это и не спрашивает заново. */
  const form = useMemo(() => {
    const shown: Record<string, string | number> = {};
    if (facts.name.trim()) shown.name = facts.name.trim();
    if (address.trim()) shown.address = address.trim();
    if (facts.category) shown.category = facts.category;
    if (facts.subtype) shown.subtype = facts.subtype;
    if (facts.steps != null) shown.steps = facts.steps;
    if (facts.stepHeightCm != null) shown.step_height_cm = facts.stepHeightCm;
    if (facts.doorWidthCm != null) shown.door_width_cm = facts.doorWidthCm;
    if (facts.ramp) shown.ramp = facts.ramp;
    if (chosen) shown.status = chosen;
    if (amenities.toilet !== 'unknown') shown.toilet = amenities.toilet;
    if (amenities.toiletAccessible !== 'unknown') shown.toilet_accessible = amenities.toiletAccessible;
    if (amenities.toiletNote.trim()) shown.toilet_note = amenities.toiletNote.trim();
    if (amenities.handWash !== 'unknown') shown.hand_wash = amenities.handWash;
    if (amenities.accessibleParking !== 'unknown') shown.accessible_parking = amenities.accessibleParking;
    if (amenities.elevator !== 'unknown') shown.elevator = amenities.elevator;
    if (amenities.navigation !== 'unknown') shown.navigation = amenities.navigation;
    if (amenities.insideSteps !== 'unknown') shown.inside_steps = amenities.insideSteps;
    if (amenities.insideDoorsWide !== 'unknown') shown.inside_doors_wide = amenities.insideDoorsWide;
    if (amenities.toiletGrabBars !== 'unknown') shown.toilet_grab_bars = amenities.toiletGrabBars;
    if (amenities.toiletDoorWide !== 'unknown') shown.toilet_door_wide = amenities.toiletDoorWide;
    return shown;
  }, [facts, chosen, amenities, address]);

  /** Помощник читает фото входа: ставит факты в пустые поля и говорит, что увидел. */
  const readEntrance = (file: File) => {
    const seq = ++lookSeq.current;
    setLooking(true);
    eyes
      .look(file)
      .then((draft) => {
        if (seq !== lookSeq.current) return;
        // Сказанное помощнику и уже заполненное человеком важнее прочитанного по фото.
        const told = toldRef.current;
        const current = factsRef.current;
        const read = factsFromDraft(draft);
        const patch: Partial<EntranceFacts> = {};
        (['steps', 'ramp', 'stepHeightCm', 'doorWidthCm'] as const).forEach((key) => {
          if (read[key] == null || key in told || current[key] != null) return;
          Object.assign(patch, { [key]: read[key] });
        });
        const filled = Object.keys(patch) as (keyof EntranceFacts)[];
        if (filled.length > 0) {
          setFacts((f) => ({ ...f, ...patch }));
          if (patch.stepHeightCm != null) setStepText(String(patch.stepHeightCm));
          if (patch.doorWidthCm != null) setDoorText(String(patch.doorWidthCm));
          setAiFields((prev) => new Set([...prev, ...filled]));
        }
        const notes = draft.notes ?? [];
        if (notes.length > 0) {
          setEntranceNote((text) => {
            if (!text.trim()) setEntranceNoteAi(true);
            return mergeNotes(text, notes);
          });
        }
        companionRef.current?.say(draft.say?.trim() || (filled.length > 0 ? SAY_FILLED : SAY_BLIND));
      })
      .catch(() => {
        if (seq === lookSeq.current) companionRef.current?.say(SAY_FAILED);
      })
      .finally(() => {
        if (seq === lookSeq.current) setLooking(false);
      });
  };

  const addPhotos = async (files: FileList | null, source: 'camera' | 'gallery') => {
    if (!files || files.length === 0) return;
    sourceRef.current = source;
    const first = photos.length === 0;
    const picked = Array.from(files).slice(0, MAX_PHOTOS - photos.length);
    // Снимок сразу читаем в память: к отправке временный файл камеры на iPhone
    // может уже не читаться. Не прочитался сейчас: оставляем как есть,
    // понятный отказ даст подготовка фото перед отправкой.
    const held = await Promise.all(picked.map((file) => holdPhotoInMemory(file).catch(() => file)));
    const added = held.map((file) => ({ file, url: URL.createObjectURL(file) }));
    if (added.length === 0) return;
    photoUrls.current.push(...added.map((a) => a.url));
    setPhotos((p) => [...p, ...added].slice(0, MAX_PHOTOS));
    if (!first) return;
    // Слово Алхаса 30.11: снял фото — экран сам плавно едет вниз, к тому, что заполнять дальше.
    setTimeout(() => placeHeadRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' }), 350);
    // Точка ставится, когда снят вход; поставленную человеком не трогаем.
    getBrowserLocation()
      .then((at) => setPoint((now) => now ?? at))
      .catch(() => setPoint((now) => now ?? getCenter()));
    readEntrance(added[0].file);
  };

  /** Следующая пустая ячейка: снять или выбрать ещё одно фото тем же путём. */
  const addMore = () => (sourceRef.current === 'gallery' ? galleryRef : cameraRef).current?.click();

  /**
   * Убрать фото. Без фото входа прочитанное по нему ничем не подтверждено:
   * такие отметки снимаются, и помощник читает фото, которое стало первым.
   */
  const removePhoto = (index: number) => {
    const gone = photos[index];
    if (!gone) return;
    const rest = photos.filter((_, i) => i !== index);
    setPhotos(rest);
    URL.revokeObjectURL(gone.url);
    setViewing(rest.length === 0 ? null : Math.min(index, rest.length - 1));
    if (index !== 0) return;
    const byPhoto = [...aiFields].filter((key) => !liveSeenRef.current.has(key));
    if (byPhoto.length > 0) {
      setFacts((f) => ({ ...f, ...Object.fromEntries(byPhoto.map((key) => [key, EMPTY_FACTS[key]])) }));
      if (byPhoto.includes('stepHeightCm')) setStepText('');
      if (byPhoto.includes('doorWidthCm')) setDoorText('');
      setAiFields((prev) => new Set([...prev].filter((key) => !byPhoto.includes(key))));
    }
    if (entranceNoteAi) {
      setEntranceNote('');
      setEntranceNoteAi(false);
    }
    if (rest.length > 0) {
      readEntrance(rest[0].file);
    } else {
      lookSeq.current += 1;
      setLooking(false);
    }
  };

  const addToiletPhotos = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const first = toiletPhotos.length === 0;
    const picked = Array.from(files).slice(0, MAX_TOILET_PHOTOS - toiletPhotos.length);
    const held = await Promise.all(picked.map((file) => holdPhotoInMemory(file).catch(() => file)));
    const added = held.map((file) => ({ file, url: URL.createObjectURL(file) }));
    toiletUrls.current.push(...added.map((a) => a.url));
    setToiletPhotos((p) => [...p, ...added]);
    // Помощник описывает первое фото, если человек сам ещё ничего не написал.
    if (!first || added.length === 0 || !eyes.describeToilet || amenities.toiletNote.trim()) return;
    setDescribing(true);
    eyes
      .describeToilet(added[0].file)
      .then((seen) => {
        if (!seen) return;
        // Человек успел ответить сам: его слова важнее.
        const now = amenitiesRef.current;
        const patch: Partial<Amenities> = {};
        const marks: ('toiletAccessible' | 'handWash')[] = [];
        if (seen.note && !noteRef.current.trim()) {
          patch.toiletNote = seen.note.slice(0, TOILET_NOTE_MAX);
          setNoteByAi(true);
        }
        if (seen.accessible && now.toiletAccessible === 'unknown') {
          patch.toiletAccessible = seen.accessible;
          marks.push('toiletAccessible');
        }
        if (seen.handWash && now.handWash === 'unknown') {
          patch.handWash = seen.handWash;
          marks.push('handWash');
        }
        if (Object.keys(patch).length === 0) return;
        setAmenities((a) => ({ ...a, ...patch }));
        if (marks.length > 0) setAiComfort((prev) => new Set([...prev, ...marks]));
      })
      .catch(() => undefined)
      .finally(() => setDescribing(false));
  };

  const removeToiletPhoto = (url: string) => setToiletPhotos((p) => p.filter((x) => x.url !== url));

  /** Человек ответил сам: отметка «по фото» с этого ответа снимается. */
  const setAmenity = (patch: Partial<Amenities>) => {
    setAmenities((a) => ({ ...a, ...patch }));
    if ('toiletAccessible' in patch || 'handWash' in patch) {
      setAiComfort((prev) => {
        const next = new Set(prev);
        if ('toiletAccessible' in patch) next.delete('toiletAccessible');
        if ('handWash' in patch) next.delete('handWash');
        return next;
      });
    }
  };

  const hasToiletPhotos = amenities.toilet === 'yes' ? toiletPhotos.length : 0;
  // Название не обязательно: без него карточка уходит под типом или категорией.
  const sendName = facts.name.trim() || facts.subtype || category?.ru || '';

  // Объект считается добавленным только после ответа сервера: карточка уходит
  // на проверку, и лишь тогда появляется строка в «Сегодня».
  const save = async () => {
    if (photos.length === 0 || sending || looking) return;
    if (!facts.category) {
      // Без категории сервер карточку не примет: просим выбрать, не ругаем.
      setNeedCategory(true);
      setCatOpen(true);
      whatRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      companionRef.current?.say(SAY_CATEGORY);
      return;
    }
    const status = chosen ?? suggestion.status;
    // Место ещё определяется: берём центр карты, пин человек поправит позже.
    const at = point ?? getCenter();
    if (!at) return;
    setSending(true);
    setSendError(null);
    let input: SubmitMapperPlaceInput | null = null;
    try {
      const photo = await prepareFacadePhoto(photos[0].file);
      // Остальные фото не обязательны: не подготовилось — карточка идёт без него.
      const extraBlobs: Blob[] = [];
      for (const p of photos.slice(1, MAX_PHOTOS)) {
        try {
          extraBlobs.push(await prepareFacadePhoto(p.file));
        } catch {
          // Это фото пропускаем, остальные идут.
        }
      }
      // Фото туалета не обязательны: не подготовилось — карточка идёт без него.
      const toiletBlobs: Blob[] = [];
      if (amenities.toilet === 'yes') {
        for (const p of toiletPhotos.slice(0, MAX_TOILET_PHOTOS)) {
          try {
            toiletBlobs.push(await prepareFacadePhoto(p.file));
          } catch {
            break;
          }
        }
      }
      input = {
        name: sendName,
        category: facts.category,
        lat: at.lat,
        lng: at.lng,
        photo,
        status,
        stepsCount: facts.steps,
        rampType: facts.ramp,
        subtype: facts.subtype,
        stepHigh: stepHighOf(facts.stepHeightCm),
        doorWide: doorWideOf(facts.doorWidthCm),
        stepHeightCm: facts.stepHeightCm,
        doorWidthCm: facts.doorWidthCm,
        stepHeightSource: facts.stepHeightCm == null ? null : aiFields.has('stepHeightCm') ? 'photo' : 'person',
        doorWidthSource: facts.doorWidthCm == null ? null : aiFields.has('doorWidthCm') ? 'photo' : 'person',
        toilet: amenities.toilet,
        toiletAccessible: amenities.toilet === 'yes' ? amenities.toiletAccessible : 'unknown',
        toiletPhotos: toiletBlobs,
        toiletNote: amenities.toilet === 'yes' ? amenities.toiletNote.trim() || null : null,
        handWash: amenities.handWash,
        accessibleParking: amenities.accessibleParking,
        elevator: amenities.elevator,
        navigation: amenities.navigation,
        insideSteps: amenities.insideSteps,
        insideDoorsWide: amenities.insideDoorsWide,
        toiletGrabBars: amenities.toilet === 'yes' ? amenities.toiletGrabBars : 'unknown',
        toiletDoorWide: amenities.toilet === 'yes' ? amenities.toiletDoorWide : 'unknown',
        entranceNote: entranceNote.trim() || null,
        address: address.trim() || null,
        // Подсказанный картой адрес остаётся предположением и для проверяющего.
        addressSource: address.trim() ? (addressByMap ? 'map' : 'person') : null,
        extraPhotos: extraBlobs,
      };
      // Без сети запрос провисел бы до таймаута: сразу идём в отложенные.
      if (ownerId && isOffline()) throw new SubmitPlaceError('unknown', 'Device is offline');
      const result = await submit(input);
      const wanted = amenities.toilet === 'yes' ? toiletPhotos.length : 0;
      setToiletLost(wanted > 0 && (result?.toiletPhotosSaved ?? wanted) < wanted);
      setNoteLost(!!input.entranceNote && result?.entranceNoteSaved === false);
      setAddressLost(!!input.address && result?.addressSaved === false);
      setMoreLost(moreAnswers(input) != null && result?.moreSaved === false);
      const wantedExtra = photos.length - 1;
      const extraSaved = Math.min(wantedExtra, result?.extraPhotosSaved ?? wantedExtra);
      setPhotosLost(wantedExtra - extraSaved);
      const fullCard = facts.steps != null && facts.doorWidthCm != null && facts.ramp != null;
      const entries = appendDay(
        {
          name: sendName || 'Без названия',
          subtype: facts.subtype,
          status,
          reason: status === suggestion.status ? suggestion.reason : 'светофор поставил картограф',
          // В счёте фото входа и те дополнительные, что легли в карточку.
          photos: 1 + extraSaved,
        },
        fullCard,
      );
      setSaved(entries);
      onSaved(entries);
    } catch (error) {
      // Связь, вход или сервер: карточка в порядке, держим её на устройстве.
      if (input && ownerId && canWait(error)) {
        const reason = outboxReason(error);
        try {
          await (outbox ?? getMapperOutbox()).add(ownerId, input, reason);
          setKept(reason);
          return;
        } catch {
          // Хранилище устройства недоступно: остаётся прежний путь с повтором.
        }
      }
      setSendError(sendErrorText(error));
    } finally {
      setSending(false);
    }
  };

  const hasPhoto = photos.length > 0;
  const choosing = !facts.category || catOpen;
  // Что сервер не взял: говорим одной строкой после отправки.
  const lost = [
    addressLost && 'адрес',
    photosLost > 0 && (photosLost === 1 ? 'дополнительное фото' : `дополнительные фото (${photosLost})`),
    toiletLost && 'фото туалета',
    noteLost && 'замечание о входе',
    moreLost && 'навигация, ответы о здании, двери и поручнях в туалете',
  ].filter((part): part is string => !!part);
  const comfortCount = [
    amenities.toilet,
    amenities.toiletAccessible,
    amenities.toiletDoorWide,
    amenities.toiletGrabBars,
    amenities.handWash,
  ].filter((v) => v !== 'unknown').length;

  // Full screen over the whole app: the map has done its job.
  return createPortal(
    <div className="nf-screen is-one" role="dialog" aria-modal="true" aria-label="Новый объект">
      <header className="nf-top">
        <span>Новый объект</span>
        <button type="button" aria-label="Закрыть" onClick={onClose}>
          <X size={22} />
        </button>
      </header>

      {canLive && (
        <LivePanel
          ref={liveRef}
          onMeasure={applyLive}
          onFrame={addLiveFrame}
          photoCount={photos.length}
          maxPhotos={MAX_PHOTOS}
          progress={{
            place: Boolean(facts.name.trim() || facts.category),
            entrance: facts.steps != null || facts.stepHeightCm != null || facts.doorWidthCm != null || Boolean(facts.ramp),
            inside:
              amenities.elevator !== 'unknown' ||
              amenities.accessibleParking !== 'unknown' ||
              amenities.insideSteps !== 'unknown' ||
              amenities.insideDoorsWide !== 'unknown',
            toilet:
              amenities.toilet !== 'unknown' ||
              amenities.toiletAccessible !== 'unknown' ||
              amenities.toiletGrabBars !== 'unknown' ||
              amenities.toiletDoorWide !== 'unknown' ||
              amenities.handWash !== 'unknown' ||
              Boolean(amenities.toiletNote.trim()),
          }}
          onJumpStep={(step) => {
            if (step === 'toilet') setComfortOpen(true);
            const target =
              step === 'place'
                ? placeHeadRef.current
                : step === 'entrance'
                  ? entranceHeadRef.current
                  : step === 'inside'
                    ? insideHeadRef.current
                    : comfortHeadRef.current;
            setTimeout(() => target?.scrollIntoView?.({ block: 'start', behavior: 'smooth' }), 50);
          }}
          liveToken={liveToken}
          liveStart={liveStart}
        />
      )}

      <PhotoInput ref={cameraRef} take={(files) => addPhotos(files, 'camera')} capture="environment" />
      <PhotoInput ref={galleryRef} take={(files) => addPhotos(files, 'gallery')} multiple />
      <PhotoInput ref={toiletRef} take={addToiletPhotos} multiple />

      {/* Слово Алхаса 30.11: всё в одном окне с прокруткой, поля видны сразу, и до фото. */}
      {!done && (
        <div className="nf-body nf-one">
          <div className={`nf-pin${hasPhoto ? '' : ' is-empty'}`}>
            {!hasPhoto && <Section n={1} title="Фото" />}
            {hasPhoto ? (
              /* То же фото открывает первая ячейка: для экранного диктора кнопка одна. */
              <button type="button" className="nf-pin-photo" tabIndex={-1} aria-hidden="true" onClick={() => setViewing(0)}>
                <img src={photos[0].url} alt="" />
              </button>
            ) : (
              <button type="button" className="nf-pin-photo is-empty" onClick={() => cameraRef.current?.click()}>
                <Camera size={36} strokeWidth={1.6} aria-hidden="true" />
                Сфотографируйте вход
              </button>
            )}
            <PhotoCells photos={photos} max={MAX_PHOTOS} onAdd={addMore} onOpen={setViewing} />
            {!hasPhoto && (
              <div className="nf-two">
                <button type="button" className="nf-btn is-work" onClick={() => cameraRef.current?.click()}>
                  <Camera size={18} aria-hidden="true" /> Камера
                </button>
                <button type="button" className="nf-btn is-ghost" onClick={() => galleryRef.current?.click()}>
                  <ImageIcon size={18} aria-hidden="true" /> Галерея
                </button>
              </div>
            )}
          </div>

          <Section n={2} title="Локация" headRef={placeHeadRef} flash={liveFlash === 'place'} />
          <section ref={whatRef} className={`nf-card nf-what${facts.category ? '' : ' is-ask'}`} aria-label="Что это">
            <span className="nf-label">{choosing ? 'Выберите, что это за место' : 'Категория'}</span>
            {choosing ? (
              <div className="nf-chips nf-cats" role="group" aria-label="Категория">
                {CATEGORIES.map((c) => (
                  <button
                    key={c.slug}
                    type="button"
                    aria-pressed={c.slug === facts.category}
                    onClick={() => {
                      if (c.slug !== facts.category) set({ category: c.slug, subtype: null });
                      setNeedCategory(false);
                      setCatOpen(false);
                    }}
                  >
                    {c.ru}
                  </button>
                ))}
              </div>
            ) : (
              <button
                type="button"
                className="nf-input nf-select"
                aria-label={`Категория: ${category?.ru}. Изменить`}
                onClick={() => setCatOpen(true)}
              >
                {category?.ru} <ChevronDown size={18} aria-hidden="true" />
              </button>
            )}
            {needCategory && !facts.category && <p className="nf-hint is-ask">Без этого карточка не уйдёт.</p>}
            {facts.category && !catOpen && (
              <div className="nf-chips" role="group" aria-label="Тип объекта">
                {(SUBTYPES[facts.category] ?? []).map((t) => (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={t === facts.subtype}
                    onClick={() => set({ subtype: t === facts.subtype ? null : t })}
                  >
                    {t}
                  </button>
                ))}
              </div>
            )}

            <label className="nf-label" htmlFor="nf-name">
              Название
            </label>
            <input
              id="nf-name"
              className="nf-input"
              placeholder={facts.subtype || 'Как называется место'}
              value={facts.name}
              onChange={(e) => set({ name: e.target.value })}
            />

            <label className="nf-label" htmlFor="nf-address">
              Адрес {addressByMap && <em className="nf-tag is-ai">по карте</em>}
            </label>
            <input
              id="nf-address"
              className="nf-input"
              placeholder="Город, улица, дом"
              autoComplete="off"
              maxLength={ADDRESS_MAX}
              value={address}
              onChange={(e) => {
                // Стёр адрес целиком: карта снова предложит свой, когда сдвинется пин.
                addressOwn.current = e.target.value.trim() !== '';
                setAddressByMap(false);
                setAddress(e.target.value);
              }}
            />
          </section>

          <section className="nf-card" aria-label="Место на карте">
            <span className="nf-label">Место на карте</span>
            <div className="nf-map">
              {point ? (
                <MapLibreMap
                  places={[]}
                  selectedPlaceId={null}
                  theme={theme}
                  useBrowserGeolocation
                  dragMode={{ lat: point.lat, lng: point.lng, onChange: (lat, lng) => setPoint({ lat, lng }) }}
                />
              ) : (
                <p className="nf-hint">Определяем место…</p>
              )}
            </div>
            <p className="nf-hint">Поставлено по вашему местоположению. Если пин не у входа, перетащите его.</p>
          </section>
          <Section n={3} title="Вход" headRef={entranceHeadRef} flash={liveFlash === 'entrance'} />
          <section className="nf-card" aria-label="Доступность">
            <span className="nf-label">
              Доступность {light == null && <em className="nf-tag is-ai">предложено</em>}
            </span>
            <div className="nf-lights" role="group" aria-label="Доступность">
              {(['green', 'yellow', 'red'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  className={`nf-light is-${s}`}
                  aria-pressed={chosen === s}
                  aria-label={STATUS_CARD[s].title}
                  onClick={() => setLight(s)}
                >
                  <span className="nf-dot" aria-hidden="true" />
                  {STATUS_CARD[s].short}
                </button>
              ))}
            </div>
            {chosen && (
              <p className="nf-hint">
                {chosen === suggestion.status ? suggestion.reason : STATUS_CARD[chosen].text}
                {suggestion.unchecked.length > 0 && ` · не проверено: ${suggestion.unchecked.join(', ')}`}
              </p>
            )}
          </section>

          <section className="nf-card" aria-label="Вход">
            {/* Алхас 1.12: парковка — часть пути до двери, первой строкой входа. */}
            <span className="nf-label">Парковка для людей с инвалидностью</span>
            <Pick
              label="Парковка для людей с инвалидностью"
              value={amenities.accessibleParking}
              none="unknown"
              options={YES_NO}
              onChange={(v) => setAmenity({ accessibleParking: v })}
            />
            <div className="nf-row2">
              <div>
                <span className="nf-label">
                  Ступени <AiMark on={aiFields.has('steps')} />
                </span>
                <div className="nf-stepper" role="group" aria-label="Ступени">
                  <button type="button" aria-label="Меньше" onClick={() => set({ steps: Math.max(0, (facts.steps ?? 0) - 1) })}>
                    <Minus size={18} />
                  </button>
                  <output>{facts.steps ?? 0}</output>
                  <button type="button" aria-label="Больше" onClick={() => set({ steps: (facts.steps ?? 0) + 1 })}>
                    <Plus size={18} />
                  </button>
                </div>
              </div>
              <div>
                <span className="nf-label">
                  Пандус <AiMark on={aiFields.has('ramp')} />
                </span>
                <select
                  className="nf-input"
                  value={facts.ramp ?? ''}
                  onChange={(e) => set({ ramp: (e.target.value || null) as RampType | null })}
                >
                  <option value="">—</option>
                  {(Object.keys(RAMP_LABEL) as RampType[]).map((r) => (
                    <option key={r} value={r}>
                      {RAMP_LABEL[r]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <span className="nf-label">Навигация</span>
            <Pick
              label="Навигация"
              value={amenities.navigation}
              none="unknown"
              options={YES_NO}
              onChange={(v) => setAmenity({ navigation: v })}
            />
            <span className="nf-label">
              Замеры <em className="nf-tag">предварительно</em>
            </span>
            <div className="nf-row2">
              {(facts.steps ?? 0) > 0 && (
                <div>
                  <label className="nf-label is-sub" htmlFor="nf-step-cm">
                    Высота ступени, см <AiMark short on={aiFields.has('stepHeightCm')} />
                  </label>
                  <input
                    id="nf-step-cm"
                    className="nf-input"
                    inputMode="numeric"
                    autoComplete="off"
                    value={stepText}
                    aria-invalid={stepText.trim() !== '' && facts.stepHeightCm == null}
                    onChange={(e) => {
                      setStepText(e.target.value);
                      set({ stepHeightCm: parseCm(e.target.value, STEP_HEIGHT_RANGE) });
                    }}
                  />
                </div>
              )}
              <div>
                <label className="nf-label is-sub" htmlFor="nf-door-cm">
                  Ширина двери, см <AiMark short on={aiFields.has('doorWidthCm')} />
                </label>
                <input
                  id="nf-door-cm"
                  className="nf-input"
                  inputMode="numeric"
                  autoComplete="off"
                  value={doorText}
                  aria-invalid={doorText.trim() !== '' && facts.doorWidthCm == null}
                  onChange={(e) => {
                    setDoorText(e.target.value);
                    set({ doorWidthCm: parseCm(e.target.value, DOOR_WIDTH_RANGE) });
                  }}
                />
              </div>
            </div>

            <label className="nf-label" htmlFor="nf-entrance-note">
              Замечание о входе <AiMark on={entranceNoteAi} />
            </label>
            <textarea
              id="nf-entrance-note"
              className="nf-input nf-textarea"
              rows={2}
              maxLength={ENTRANCE_NOTE_MAX}
              placeholder="Например: справа труба у порога"
              value={entranceNote}
              onChange={(e) => {
                setEntranceNoteAi(false);
                setEntranceNote(e.target.value);
              }}
            />
          </section>

          <Section n={4} title="Приставной пандус" />
          <section className="nf-card" aria-label="Приставной пандус">
            <div className="nf-chips" role="group" aria-label="Приставной пандус">
              {(
                [
                  ['portable_available', 'На месте'],
                  ['portable_on_request', 'По просьбе'],
                  ['none', 'Нет'],
                ] as [RampType, string][]
              ).map(([value, label]) => {
                const portable = facts.ramp === 'portable_available' || facts.ramp === 'portable_on_request';
                const pressed = value === 'none' ? facts.ramp != null && !portable : facts.ramp === value;
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={pressed}
                    onClick={() => {
                      // «Нет» снимает только приставной: постоянный пандус и подъёмник остаются.
                      if (value === 'none') set({ ramp: portable || facts.ramp == null ? 'none' : facts.ramp });
                      else set({ ramp: value });
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </section>

          <Section n={5} title="В здании" headRef={insideHeadRef} flash={liveFlash === 'inside'} />
          <section className="nf-card" aria-label="В здании">
            <span className="nf-label">Ступени внутри</span>
            <Pick
              label="Ступени внутри"
              value={amenities.insideSteps}
              none="unknown"
              options={YES_NO}
              onChange={(v) => setAmenity({ insideSteps: v })}
            />
            <span className="nf-label">Двери внутри от 80 см</span>
            <Pick
              label="Двери внутри от 80 см"
              value={amenities.insideDoorsWide}
              none="unknown"
              options={YES_NO}
              onChange={(v) => setAmenity({ insideDoorsWide: v })}
            />
            <span className="nf-label">Лифт между этажами</span>
            <Pick
              label="Лифт между этажами"
              value={amenities.elevator}
              none="unknown"
              options={YES_NO}
              onChange={(v) => setAmenity({ elevator: v })}
            />
          </section>
          <section className={`nf-card nf-fold${comfortOpen ? ' is-open' : ''}`}>
            <button
              ref={comfortHeadRef}
              type="button"
              className="nf-fold-head"
              aria-expanded={comfortOpen}
              aria-controls="nf-comfort"
              onClick={() => setComfortOpen((open) => !open)}
            >
              <span>Туалет и удобства</span>
              <small>{comfortCount > 0 || hasToiletPhotos ? `отмечено: ${Math.max(comfortCount, 1)}` : 'по желанию'}</small>
              <ChevronDown size={18} aria-hidden="true" />
            </button>
            {comfortOpen && (
              <div id="nf-comfort" className="nf-fold-body">
                <span className="nf-label">Туалет</span>
                <Pick
                  label="Туалет"
                  value={amenities.toilet}
                  none="unknown"
                  options={[
                    ['yes', 'Есть'],
                    ['no', 'Нет'],
                  ]}
                  onChange={(v) => setAmenity({ toilet: v })}
                />
                {/* Алхас 1.12: доступность туалета видна сразу, не прячется за «Есть». */}
                {amenities.toilet !== 'no' && (
                  <>
                    <span className="nf-label">
                      Доступен на коляске <AiMark on={aiComfort.has('toiletAccessible')} />
                    </span>
                    <Pick<ToiletAccessible>
                      label="Доступен на коляске"
                      value={amenities.toiletAccessible}
                      none="unknown"
                      options={[
                        ['yes', 'Да'],
                        ['partial', 'Частично'],
                        ['no', 'Нет'],
                      ]}
                      // Ответ о доступности значит, что туалет есть.
                      onChange={(v) => setAmenity(v === 'unknown' ? { toiletAccessible: v } : { toiletAccessible: v, toilet: 'yes' })}
                    />
                    <span className="nf-label">Дверь от 80 см</span>
                    <Pick
                      label="Дверь в туалет от 80 см"
                      value={amenities.toiletDoorWide}
                      none="unknown"
                      options={YES_NO}
                      onChange={(v) => setAmenity(v === 'unknown' ? { toiletDoorWide: v } : { toiletDoorWide: v, toilet: 'yes' })}
                    />
                    <span className="nf-label">Поручни</span>
                    <Pick
                      label="Поручни"
                      value={amenities.toiletGrabBars}
                      none="unknown"
                      options={YES_NO}
                      onChange={(v) => setAmenity(v === 'unknown' ? { toiletGrabBars: v } : { toiletGrabBars: v, toilet: 'yes' })}
                    />
                  </>
                )}
                {amenities.toilet === 'yes' && (
                  <>
                    <span className="nf-label">Фото туалета</span>
                    <div className="nf-thumbs">
                      {toiletPhotos.map((p, i) => (
                        <span key={p.url} className="nf-thumb">
                          <img src={p.url} alt={`Фото туалета ${i + 1}`} />
                          <button type="button" aria-label={`Убрать фото туалета ${i + 1}`} onClick={() => removeToiletPhoto(p.url)}>
                            <X size={14} />
                          </button>
                        </span>
                      ))}
                      {toiletPhotos.length < MAX_TOILET_PHOTOS && (
                        <button type="button" aria-label="Добавить фото туалета" onClick={() => toiletRef.current?.click()}>
                          <Camera size={22} />
                        </button>
                      )}
                    </div>
                    <label className="nf-label" htmlFor="nf-toilet-note">
                      Описание <AiMark on={noteByAi} />
                    </label>
                    <textarea
                      id="nf-toilet-note"
                      className="nf-input nf-textarea"
                      rows={3}
                      maxLength={TOILET_NOTE_MAX}
                      placeholder={describing ? 'Помощник описывает фото…' : ''}
                      value={amenities.toiletNote}
                      onChange={(e) => {
                        setNoteByAi(false);
                        setAmenity({ toiletNote: e.target.value });
                      }}
                    />
                  </>
                )}

                <span className="nf-label">
                  Можно помыть руки <AiMark on={aiComfort.has('handWash')} />
                </span>
                <Pick
                  label="Можно помыть руки"
                  value={amenities.handWash}
                  none="unknown"
                  options={YES_NO}
                  onChange={(v) => setAmenity({ handWash: v })}
                />
              </div>
            )}
          </section>
        </div>
      )}

      {saved && (
        <div className="nf-body nf-done">
          <span className="nf-done-mark">
            <Check size={40} aria-hidden="true" />
          </span>
          <h2>{sendName || 'Объект'} — на проверке</h2>
          <p className="nf-hint">Модератор посмотрит карточку, и объект появится на карте.</p>
          {lost.length > 0 && <p className="nf-hint">Не сохранилось: {lost.join(', ')}. Карточка ушла без этого.</p>}
          <p className="nf-karma">+{saved[saved.length - 1].karma} кармы</p>
          <p className="nf-hint">Сегодня добавлено: {saved.length}</p>
          <button type="button" className="nf-btn is-work" onClick={onAnother}>
            Ещё объект
          </button>
          <button type="button" className="nf-btn is-ghost" onClick={onOpenDay}>
            Кабинет
          </button>
        </div>
      )}

      {!saved && kept && (
        <div className="nf-body nf-done is-kept">
          <span className="nf-done-mark">
            <CloudOff size={38} aria-hidden="true" />
          </span>
          <h2>{sendName || 'Объект'} — сохранён на устройстве</h2>
          <p className="nf-hint">{keptText(kept)}</p>
          <p className="nf-hint">Объекты, которые ждут отправки, видны в кабинете.</p>
          <button type="button" className="nf-btn is-work" onClick={onAnother}>
            Ещё объект
          </button>
          <button type="button" className="nf-btn is-ghost" onClick={onOpenDay}>
            Кабинет
          </button>
        </div>
      )}

      {!done && (
        <Companion
          ref={companionRef}
          form={form}
          onAnswer={applyAnswer}
          looking={looking}
          placeholder={
            !hasPhoto
              ? 'Спросите помощника'
              : !facts.category
                ? 'Это аптека, две ступени'
                : comfortOpen
                  ? 'Туалет есть, поручней нет'
                  : 'Две ступени, дверь 90'
          }
          canLive={canLive}
          onLive={() => liveRef.current?.begin()}
          ask={ask}
        />
      )}

      {!done && viewing != null && photos[viewing] && (
        <PhotoViewer
          photos={photos}
          index={viewing}
          onIndex={setViewing}
          onRemove={removePhoto}
          onClose={() => setViewing(null)}
        />
      )}

      {!done && (
        <footer className="nf-foot">
          {sendError && (
            <p className="nf-send-error" role="alert">
              {sendError}
            </p>
          )}
          <button
            type="button"
            className="nf-btn is-final"
            disabled={!hasPhoto || sending || looking}
            aria-busy={sending}
            onClick={() => void save()}
          >
            <Check size={18} aria-hidden="true" />
            {sending ? 'Отправляем…' : sendError ? 'Повторить отправку' : 'Всё верно, отправить'}
          </button>
        </footer>
      )}
    </div>,
    document.body,
  );
}
