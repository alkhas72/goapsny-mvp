/** Прямоугольник кружка на экране. */
export interface CalloutTarget {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface CalloutPlace {
  /** С какой стороны от кружка стоит выноска. */
  side: 'below' | 'above' | 'left' | 'right';
  left: number;
  top: number;
  /** Где на кромке выноски сидит хвостик: отступ от её левого или верхнего края. */
  tail: number;
}

const CALLOUT_GAP = 18;
const CALLOUT_EDGE = 14;
const TAIL_INSET = 22;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/**
 * Место выноски (Алхас, 1.12: «чтобы привязку имел хвостиком к элементу»).
 * Выноска встаёт рядом с кружком и не закрывает его: под верхними кружками,
 * сбоку от боковых столбиков, над серединой. Хвостик смотрит в центр кружка.
 * Образцы в Mobbin: Tabby, Headspace, Acorns.
 */
export function calloutPlace(
  rect: CalloutTarget,
  viewport: { width: number; height: number },
  card: { width: number; height: number },
): CalloutPlace {
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const maxLeft = viewport.width - CALLOUT_EDGE - card.width;
  const maxTop = viewport.height - CALLOUT_EDGE - card.height;
  const tailAlong = (center: number, start: number, length: number) =>
    clamp(center - start, TAIL_INSET, length - TAIL_INSET);

  const below = (): CalloutPlace => {
    const left = clamp(cx - card.width / 2, CALLOUT_EDGE, maxLeft);
    return { side: 'below', left, top: rect.top + rect.height + CALLOUT_GAP, tail: tailAlong(cx, left, card.width) };
  };
  const above = (): CalloutPlace => {
    const left = clamp(cx - card.width / 2, CALLOUT_EDGE, maxLeft);
    return { side: 'above', left, top: rect.top - CALLOUT_GAP - card.height, tail: tailAlong(cx, left, card.width) };
  };

  if (cy < viewport.height / 3) return below();
  if (cx > viewport.width * 0.62) {
    const top = clamp(cy - card.height / 2, CALLOUT_EDGE, maxTop);
    return { side: 'left', left: rect.left - CALLOUT_GAP - card.width, top, tail: tailAlong(cy, top, card.height) };
  }
  if (cx < viewport.width * 0.38) {
    const top = clamp(cy - card.height / 2, CALLOUT_EDGE, maxTop);
    return { side: 'right', left: rect.left + rect.width + CALLOUT_GAP, top, tail: tailAlong(cy, top, card.height) };
  }
  const up = above();
  return up.top >= CALLOUT_EDGE ? up : below();
}
