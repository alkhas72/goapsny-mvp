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

  const sides: Record<CalloutPlace['side'], () => CalloutPlace> = {
    below: () => {
      const left = clamp(cx - card.width / 2, CALLOUT_EDGE, maxLeft);
      return { side: 'below', left, top: rect.top + rect.height + CALLOUT_GAP, tail: tailAlong(cx, left, card.width) };
    },
    above: () => {
      const left = clamp(cx - card.width / 2, CALLOUT_EDGE, maxLeft);
      return { side: 'above', left, top: rect.top - CALLOUT_GAP - card.height, tail: tailAlong(cx, left, card.width) };
    },
    left: () => {
      const top = clamp(cy - card.height / 2, CALLOUT_EDGE, maxTop);
      return { side: 'left', left: rect.left - CALLOUT_GAP - card.width, top, tail: tailAlong(cy, top, card.height) };
    },
    right: () => {
      const top = clamp(cy - card.height / 2, CALLOUT_EDGE, maxTop);
      return { side: 'right', left: rect.left + rect.width + CALLOUT_GAP, top, tail: tailAlong(cy, top, card.height) };
    },
  };

  // Сколько выноски уходит за край экрана, если поставить её с этой стороны.
  const spill = (place: CalloutPlace) =>
    Math.max(0, CALLOUT_EDGE - place.left) +
    Math.max(0, place.left + card.width - (viewport.width - CALLOUT_EDGE)) +
    Math.max(0, CALLOUT_EDGE - place.top) +
    Math.max(0, place.top + card.height - (viewport.height - CALLOUT_EDGE));

  // Сначала привычная сторона, за ней остальные: метка места может стоять
  // где угодно, и выноска обязана встать на экран целиком.
  const first: CalloutPlace['side'] =
    cy < viewport.height / 3 ? 'below' : cx > viewport.width * 0.62 ? 'left' : cx < viewport.width * 0.38 ? 'right' : 'above';
  const order = [first, ...(['above', 'below', 'left', 'right'] as const).filter((side) => side !== first)];
  let best: CalloutPlace | null = null;
  let bestSpill = Infinity;
  for (const side of order) {
    const place = sides[side]();
    const over = spill(place);
    if (over === 0) return place;
    if (over < bestSpill) {
      best = place;
      bestSpill = over;
    }
  }
  return best as CalloutPlace;
}

/** Прямоугольник в координатах экрана, как его отдаёт getBoundingClientRect. */
export interface ScreenRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

/**
 * Кружок в координатах рамки знакомства. Выноска и подсветка стоят внутри
 * рамки, и рамка же служит им экраном: так место не зависит от того, как
 * браузер считает высоту окна и к чему привязывает position: fixed.
 */
export function toFrame(rect: ScreenRect, frame: ScreenRect): CalloutTarget {
  return { top: rect.top - frame.top, left: rect.left - frame.left, width: rect.width, height: rect.height };
}

/** Кружок виден целиком: на то, что ушло за край, показывать нельзя. */
export function fitsFrame(rect: CalloutTarget, frame: { width: number; height: number }, slack = 2): boolean {
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.left >= -slack &&
    rect.top >= -slack &&
    rect.left + rect.width <= frame.width + slack &&
    rect.top + rect.height <= frame.height + slack
  );
}

/** Кружок стоит на месте: сдвиг меньше половины пикселя. */
export function sameRect(a: CalloutTarget | null, b: CalloutTarget | null): boolean {
  if (!a || !b) return a === b;
  return (
    Math.abs(a.top - b.top) < 0.5 &&
    Math.abs(a.left - b.left) < 0.5 &&
    Math.abs(a.width - b.width) < 0.5 &&
    Math.abs(a.height - b.height) < 0.5
  );
}
