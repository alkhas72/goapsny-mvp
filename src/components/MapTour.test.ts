import { describe, expect, it } from 'vitest';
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
