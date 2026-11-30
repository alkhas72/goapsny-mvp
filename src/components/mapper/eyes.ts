/**
 * The assistant's eyes: what it reads from a photo.
 *
 * `cloudEyes` sends the photo through the assistant seam v1
 * (`docs/assistant-seam-v1.md`, `POST /api/assistant`): the photo is
 * re-encoded on the phone (no EXIF with the location, at most 1280 px a side)
 * and goes to the model as taken (Arbitrator 25.11). From the entrance photo
 * the assistant names only the entrance facts: steps, step height, door width,
 * ramp (Arbitrator 28.11). What the place is, the person chooses. The answer
 * is a draft: rough centimetres are marked preliminary and the mapper corrects
 * them. When the assistant is not connected or fails, the fields simply stay
 * empty.
 *
 * `demoEyes` is a fixed answer with no network, for tests and demos.
 */
import type { RampType } from '../../shared/index';
import { askAssistantV1, type AssistantApiOptions, type AssistantV1Proposal } from '../../services/assistantApi';
import { shrinkToBase64 } from '../../utils/photo';
import {
  DOOR_WIDTH_RANGE,
  STEP_HEIGHT_RANGE,
  TOILET_NOTE_MAX,
  type EntranceDraft,
  type ToiletDraft,
} from './assistant';

export interface AssistantEyes {
  look(photo: File): Promise<EntranceDraft>;
  /** Что видно на фото туалета; null: сказать нечего. */
  describeToilet?(photo: File): Promise<ToiletDraft | null>;
}

const RAMPS: readonly RampType[] = ['none', 'permanent', 'portable_on_request', 'portable_available', 'lift'];

function whole(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : null;
}

function valueOf(proposals: AssistantV1Proposal[], field: string): string | number | undefined {
  return proposals.find((p) => p.field === field)?.value;
}

/**
 * The server's proposals, checked once more: only the entrance facts get in,
 * nothing outside the lists and ranges.
 */
export function draftFromProposals(proposals: AssistantV1Proposal[]): EntranceDraft {
  const steps = whole(valueOf(proposals, 'steps'), 0, 60);
  const ramp = valueOf(proposals, 'ramp');
  return {
    stepsVisible: steps,
    ramp: RAMPS.includes(ramp as RampType) ? (ramp as RampType) : null,
    // Без ступеней высоты ступени нет.
    stepHeightCm: steps === 0 ? null : whole(valueOf(proposals, 'step_height_cm'), STEP_HEIGHT_RANGE[0], STEP_HEIGHT_RANGE[1]),
    doorWidthCm: whole(valueOf(proposals, 'door_width_cm'), DOOR_WIDTH_RANGE[0], DOOR_WIDTH_RANGE[1]),
  };
}

export function toiletFromProposals(proposals: AssistantV1Proposal[]): ToiletDraft | null {
  const rawNote = valueOf(proposals, 'toilet_note');
  const note = typeof rawNote === 'string' ? rawNote.trim().slice(0, TOILET_NOTE_MAX) : '';
  const accessible = valueOf(proposals, 'toilet_accessible');
  const handWash = valueOf(proposals, 'hand_wash');
  const draft: ToiletDraft = {
    note: note || null,
    accessible: accessible === 'yes' || accessible === 'partial' || accessible === 'no' ? accessible : null,
    handWash: handWash === 'yes' || handWash === 'no' ? handWash : null,
  };
  return draft.note || draft.accessible || draft.handWash ? draft : null;
}

export function cloudEyes(options: AssistantApiOptions = {}): AssistantEyes {
  return {
    async look(photo) {
      const image = await shrinkToBase64(photo);
      const answer = await askAssistantV1({ app: 'map', event: 'photo', photoKind: 'entrance', photo: image }, options);
      const notEntrance = answer.status === 'not_entrance';
      return {
        ...draftFromProposals(notEntrance ? [] : answer.proposals),
        say: answer.say,
        notEntrance,
        notes: answer.notes,
      };
    },
    async describeToilet(photo) {
      const image = await shrinkToBase64(photo);
      const answer = await askAssistantV1({ app: 'map', event: 'photo', photoKind: 'toilet', photo: image }, options);
      return toiletFromProposals(answer.proposals);
    },
  };
}

export const demoEyes: AssistantEyes = {
  async look() {
    await new Promise((r) => setTimeout(r, 1600));
    return {
      stepsVisible: 2,
      ramp: 'none',
      stepHeightCm: 15,
      doorWidthCm: 90,
      say: 'Вижу две ступени около 15 см, пандуса нет. Проверьте и поправьте.',
    };
  },
};
