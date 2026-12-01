/**
 * Mapper assistant — the logic behind the add flow.
 *
 * It looks at the entrance photo, fills in what it can see; the mapper checks
 * and measures the rest. The traffic light is suggested with a reason, after the AIS
 * methodology (Wheelmap-compatible, stricter): green — step-free entrance;
 * yellow — one low step (≤ 5 cm) or a portable ramp; red — steps without a
 * ramp, a high step or a door narrower than 80 cm.
 *
 * The 5 cm border is the Arbitrator's decision of 25.11: AIS builds portable
 * ramps starting from a 5 cm step, so the mark colour follows the same border
 * (Wheelmap and OSM draw it at 7 cm).
 *
 * 25.11 the Arbitrator replaced the «higher than 5 cm / wider than 80 cm»
 * questions with numbers: the step height and the door width go in as
 * centimetres. A measure has two states: preliminary (read from the photo or
 * typed by the volunteer) and final (the auditor's measure in the ramp layer).
 * Everything the mapper path sends is preliminary.
 */
import type { AccessibilityStatus, RampType, ToiletAccessible } from '../../shared/index';
import { PLACE_TYPE_NAMES } from '../../shared/index';

export type YesNoUnknown = 'yes' | 'no' | 'unknown';

/** A step up to this height counts as low; AIS ramps start above it. */
export const STEP_BORDER_CM = 5;
/** A door at least this wide lets a wheelchair through. */
export const DOOR_BORDER_CM = 80;
/** What the server accepts (migration 20261125090000). */
export const STEP_HEIGHT_RANGE = [0, 100] as const;
export const DOOR_WIDTH_RANGE = [30, 500] as const;

/** Who gave the number: read from the photo, or typed by a person. */
export type MeasureSource = 'photo' | 'person';

/**
 * What the assistant read from the entrance photo. Null — not visible.
 *
 * Решение Арбитра 28.11: по снимку помощник называет только факты входа
 * (ступени, высота, дверь, пандус). Название, категорию и тип выбирает человек.
 */
export interface EntranceDraft {
  stepsVisible: number | null;
  ramp: RampType | null;
  /** Rough centimetres read from the photo; the mapper corrects them. */
  stepHeightCm: number | null;
  doorWidthCm: number | null;
  /** Что помощник сказал о снимке, одной-двумя фразами. */
  say?: string;
  /** На снимке не вход: поля пусты, помощник просит снять вход целиком. */
  notEntrance?: boolean;
  /** Замечания о входе, которые не ложатся в поля («справа труба у порога»). */
  notes?: string[];
}

/** Что помощник прочёл по фото туалета. Null: по снимку не видно. */
export interface ToiletDraft {
  note: string | null;
  accessible: Exclude<ToiletAccessible, 'unknown'> | null;
  handWash: 'yes' | 'no' | null;
}

/** Facts the mapper confirmed; the place card is built from these. */
export interface EntranceFacts {
  category: string | null;
  subtype: string | null;
  name: string;
  steps: number | null;
  /** Height of the highest step, cm. Null — not measured. */
  stepHeightCm: number | null;
  ramp: RampType | null;
  /** Clear width of the door, cm. Null — not measured. */
  doorWidthCm: number | null;
}

export const EMPTY_FACTS: EntranceFacts = {
  category: null,
  subtype: null,
  name: '',
  steps: null,
  stepHeightCm: null,
  ramp: null,
  doorWidthCm: null,
};

/** «Is there a step higher than 5 cm» — derived from the number. */
export function stepHighOf(cm: number | null): YesNoUnknown {
  if (cm == null) return 'unknown';
  return cm > STEP_BORDER_CM ? 'yes' : 'no';
}

/** «Is the door wide enough» — derived from the number. */
export function doorWideOf(cm: number | null): YesNoUnknown {
  if (cm == null) return 'unknown';
  return cm >= DOOR_BORDER_CM ? 'yes' : 'no';
}

/** Typed centimetres → a whole number inside the range, or null. */
export function parseCm(text: string, range: readonly [number, number]): number | null {
  const cleaned = text.replace(',', '.').trim();
  if (!cleaned) return null;
  const n = Math.round(Number(cleaned));
  if (!Number.isFinite(n) || n < range[0] || n > range[1]) return null;
  return n;
}

/**
 * The toilet step and the three marks. Everything here is optional: an
 * untouched answer stays `unknown` and is not sent as a fact.
 */
export interface Amenities {
  toilet: YesNoUnknown;
  toiletAccessible: ToiletAccessible;
  toiletNote: string;
  /** A place to wash hands. */
  handWash: YesNoUnknown;
  /** Parking for people with disabilities; ordinary parking is not asked. */
  accessibleParking: YesNoUnknown;
  /** An elevator between floors; a platform lift at the entrance is a ramp type. */
  elevator: YesNoUnknown;
  /** Signs or tactile guidance on the way in (section «Вход»). */
  navigation: YesNoUnknown;
  /** Steps inside the building, past the entrance. */
  insideSteps: YesNoUnknown;
  /** Inside doorways at least 80 cm wide. */
  insideDoorsWide: YesNoUnknown;
  /** Grab bars in the toilet. */
  toiletGrabBars: YesNoUnknown;
  /** Toilet door at least 80 cm wide; a narrow one makes the toilet inaccessible. */
  toiletDoorWide: YesNoUnknown;
}

export const EMPTY_AMENITIES: Amenities = {
  toilet: 'unknown',
  toiletAccessible: 'unknown',
  toiletNote: '',
  handWash: 'unknown',
  accessibleParking: 'unknown',
  elevator: 'unknown',
  navigation: 'unknown',
  insideSteps: 'unknown',
  insideDoorsWide: 'unknown',
  toiletGrabBars: 'unknown',
  toiletDoorWide: 'unknown',
};

export const MAX_TOILET_PHOTOS = 2;
export const TOILET_NOTE_MAX = 500;

export function amenitiesTouched(a: Amenities, photos: number): boolean {
  return (
    photos > 0 ||
    a.toilet !== 'unknown' ||
    a.handWash !== 'unknown' ||
    a.accessibleParking !== 'unknown' ||
    a.elevator !== 'unknown' ||
    a.navigation !== 'unknown' ||
    a.insideSteps !== 'unknown' ||
    a.insideDoorsWide !== 'unknown' ||
    a.toiletGrabBars !== 'unknown' ||
    a.toiletDoorWide !== 'unknown'
  );
}

export interface StatusSuggestion {
  status: Exclude<AccessibilityStatus, 'gray'>;
  reason: string;
  /** What is still unchecked; the card stays honest about it. */
  unchecked: string[];
}

function stepsWord(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return 'ступень';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'ступени';
  return 'ступеней';
}

/** Traffic light with a plain-language reason (status_reason). */
export function suggestStatus(facts: EntranceFacts): StatusSuggestion {
  const unchecked: string[] = [];
  if (facts.steps == null) unchecked.push('ступени');
  if (facts.doorWidthCm == null) unchecked.push('ширина двери');

  const steps = facts.steps ?? 0;
  const permanentRamp = facts.ramp === 'permanent';
  const lift = facts.ramp === 'lift';
  const portableRamp = facts.ramp === 'portable_available' || facts.ramp === 'portable_on_request';

  if (facts.doorWidthCm != null && facts.doorWidthCm < DOOR_BORDER_CM) {
    return {
      status: 'red',
      reason: `дверь ${facts.doorWidthCm} см, уже ${DOOR_BORDER_CM} см — коляска не проходит`,
      unchecked,
    };
  }
  if (steps === 0 || permanentRamp || lift) {
    const reason = steps === 0 ? 'вход без ступеней' : lift ? 'есть подъёмник у входа' : 'есть постоянный пандус';
    return { status: 'green', reason, unchecked };
  }
  if (portableRamp) {
    const how = facts.ramp === 'portable_on_request' ? 'по просьбе' : 'на месте';
    return {
      status: 'yellow',
      reason: `${steps} ${stepsWord(steps)}, приставной пандус ${how}`,
      unchecked,
    };
  }
  if (steps === 1 && facts.stepHeightCm != null && facts.stepHeightCm <= STEP_BORDER_CM) {
    return { status: 'yellow', reason: `одна низкая ступень, ${facts.stepHeightCm} см`, unchecked };
  }
  if (facts.stepHeightCm == null) unchecked.push('высота ступени');
  return {
    status: 'red',
    reason: `${steps} ${stepsWord(steps)} без пандуса`,
    unchecked,
  };
}

/** Facts pre-filled from the assistant's look at the photo: the entrance only. */
export function factsFromDraft(draft: EntranceDraft): EntranceFacts {
  return {
    ...EMPTY_FACTS,
    steps: draft.stepsVisible,
    ramp: draft.ramp,
    stepHeightCm: draft.stepHeightCm,
    doorWidthCm: draft.doorWidthCm,
  };
}

/** Замечание о входе: сколько знаков держит карточка. */
export const ENTRANCE_NOTE_MAX = 500;

/**
 * Замечания помощника дописываются к тому, что уже стоит в поле: повтор
 * не добавляется, слова человека не стираются.
 */
export function mergeNotes(current: string, notes: string[]): string {
  let text = current.trim();
  for (const raw of notes) {
    const note = raw.replace(/\s+/g, ' ').trim();
    if (!note || text.toLowerCase().includes(note.toLowerCase().replace(/[.!]+$/, ''))) continue;
    const sentence = /[.!?…]$/.test(note) ? note : `${note}.`;
    text = text ? `${text} ${sentence}` : sentence;
  }
  return text.slice(0, ENTRANCE_NOTE_MAX);
}

/**
 * Типы объектов внутри группы: картограф выбирает из них, а не печатает.
 * Список один на всё приложение и равен типам OpenStreetMap: `src/shared/placeTypes.ts`.
 */
export const SUBTYPES: Record<string, string[]> = PLACE_TYPE_NAMES;
