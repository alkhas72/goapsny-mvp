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
