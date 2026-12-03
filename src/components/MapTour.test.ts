import { describe, expect, it } from 'vitest';
import { calloutPlace } from '../utils/calloutPlace';
import { labelPlace } from './MapTour';

describe('labelPlace', () => {
  it('от правого столбика название выезжает влево', () => {
    expect(labelPlace({ top: 590, left: 332, width: 44, height: 44 }, 390).side).toBe('left');
  });
  it('от левого кружка — вправо', () => {
    expect(labelPlace({ top: 590, left: 14, width: 44, height: 44 }, 390).side).toBe('right');
  });
  it('над серединной кнопкой — вверх', () => {
    expect(labelPlace({ top: 570, left: 163, width: 64, height: 64 }, 390).side).toBe('top');
  });
});

describe('calloutPlace', () => {
  const viewport = { width: 390, height: 664 };
  const card = { width: 250, height: 118 };
  const overlaps = (rect: { top: number; left: number; width: number; height: number }) => {
    const place = calloutPlace(rect, viewport, card);
    return !(
      place.left + card.width <= rect.left ||
      place.left >= rect.left + rect.width ||
      place.top + card.height <= rect.top ||
      place.top >= rect.top + rect.height
    );
  };

  it('под верхней кнопкой, хвостик под её центром', () => {
    const search = { top: 10, left: 280, width: 44, height: 44 };
    const place = calloutPlace(search, viewport, card);
    expect(place.side).toBe('below');
    expect(place.top).toBeGreaterThan(search.top + search.height);
    expect(place.left + place.tail).toBe(302);
  });

  it('слева от правого столбика, хвостик на высоте кружка', () => {
    const locate = { top: 592, left: 332, width: 44, height: 44 };
    const place = calloutPlace(locate, viewport, card);
    expect(place.side).toBe('left');
    expect(place.top + card.height).toBeLessThanOrEqual(viewport.height - 14);
    expect(place.top + place.tail).toBe(614);
  });

  it('справа от левого кружка и над серединной кнопкой', () => {
    expect(calloutPlace({ top: 592, left: 14, width: 44, height: 44 }, viewport, card).side).toBe('right');
    expect(calloutPlace({ top: 548, left: 163, width: 64, height: 64 }, viewport, card).side).toBe('above');
  });

  it('пин у верхнего края: выноска уходит под него', () => {
    expect(calloutPlace({ top: 230, left: 150, width: 34, height: 44 }, viewport, { width: 250, height: 240 }).side).toBe('below');
  });

  it('ни на одном кружке выноска не лежит', () => {
    const rects = [
      { top: 10, left: 280, width: 44, height: 44 },
      { top: 10, left: 332, width: 44, height: 44 },
      { top: 66, left: 332, width: 44, height: 44 },
      { top: 492, left: 332, width: 44, height: 88 },
      { top: 592, left: 332, width: 44, height: 44 },
      { top: 548, left: 163, width: 64, height: 64 },
      { top: 592, left: 14, width: 44, height: 44 },
      { top: 300, left: 180, width: 34, height: 44 },
    ];
    for (const rect of rects) expect(overlaps(rect)).toBe(false);
  });
});

describe('рамка знакомства', () => {
  it('кружок переводится в координаты рамки, где бы она ни стояла', async () => {
    const { toFrame } = await import('../utils/calloutPlace');
    const frame = { top: 47, left: 0, width: 390, height: 617 };
    expect(toFrame({ top: 57, left: 280, width: 44, height: 44 }, frame)).toEqual({ top: 10, left: 280, width: 44, height: 44 });
  });

  it('на кружок за краем рамки показывать нельзя', async () => {
    const { fitsFrame } = await import('../utils/calloutPlace');
    const frame = { width: 390, height: 664 };
    expect(fitsFrame({ top: 300, left: 170, width: 44, height: 44 }, frame)).toBe(true);
    expect(fitsFrame({ top: 640, left: 170, width: 44, height: 44 }, frame)).toBe(false);
    expect(fitsFrame({ top: 300, left: -30, width: 44, height: 44 }, frame)).toBe(false);
    expect(fitsFrame({ top: 300, left: 170, width: 0, height: 0 }, frame)).toBe(false);
  });

  it('кружок считается стоящим, пока сдвиг меньше половины пикселя', async () => {
    const { sameRect } = await import('../utils/calloutPlace');
    const a = { top: 300, left: 170, width: 44, height: 44 };
    expect(sameRect(a, { ...a, top: 300.3 })).toBe(true);
    expect(sameRect(a, { ...a, top: 301 })).toBe(false);
    expect(sameRect(a, null)).toBe(false);
  });
});

describe('calloutPlace: метка места где угодно', () => {
  const card = { width: 250, height: 157 };
  const frames = [
    { width: 320, height: 568 },
    { width: 390, height: 664 },
    { width: 402, height: 690 },
    { width: 430, height: 800 },
  ];

  it('выноска целиком на экране и не лежит на кружке при любом месте метки', () => {
    for (const frame of frames) {
      const cardHere = { width: Math.min(card.width, frame.width - 96), height: card.height };
      for (let left = 0; left <= frame.width - 44; left += 13) {
        for (let top = 0; top <= frame.height - 44; top += 17) {
          const rect = { top, left, width: 44, height: 44 };
          const place = calloutPlace(rect, frame, cardHere);
          const where = `${frame.width}×${frame.height} метка ${left},${top} сторона ${place.side}`;
          expect(place.left, where).toBeGreaterThanOrEqual(0);
          expect(place.top, where).toBeGreaterThanOrEqual(0);
          expect(place.left + cardHere.width, where).toBeLessThanOrEqual(frame.width);
          expect(place.top + cardHere.height, where).toBeLessThanOrEqual(frame.height);
          const overlaps = !(
            place.left + cardHere.width <= rect.left ||
            place.left >= rect.left + rect.width ||
            place.top + cardHere.height <= rect.top ||
            place.top >= rect.top + rect.height
          );
          expect(overlaps, where).toBe(false);
        }
      }
    }
  });
});

describe('знакомство', () => {
  it('не больше четырёх выводов, у каждого название и одна строка (Алхас, 3.12)', async () => {
    const { TOUR_STEPS } = await import('./MapTour');
    expect(TOUR_STEPS.length).toBeGreaterThanOrEqual(3);
    expect(TOUR_STEPS.length).toBeLessThanOrEqual(4);
    for (const step of TOUR_STEPS) {
      expect(step.selectors.length).toBeGreaterThan(0);
      expect(step.name.length).toBeGreaterThan(0);
      expect(step.hint.length).toBeLessThanOrEqual(120);
    }
  });
});
