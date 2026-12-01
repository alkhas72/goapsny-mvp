import { describe, expect, it } from 'vitest';
import { buildGoApsnyStyle, SATELLITE_TILES } from './goapsnyBasemap';

describe('подложка карты', () => {
  it('спутник: только снимок', () => {
    const style = buildGoApsnyStyle('light', { mode: 'satellite' });
    expect(style.layers.map((l) => l.id)).toEqual(['satellite']);
    expect((style.sources.satellite as { tiles: string[] }).tiles).toEqual([SATELLITE_TILES]);
  });

  it('гибрид: снимок, поверх дороги и подписи, без заливок и домов', () => {
    const style = buildGoApsnyStyle('light', { mode: 'hybrid' });
    const ids = style.layers.map((l) => l.id);
    expect(ids[0]).toBe('satellite');
    expect(ids).toContain('roads_major');
    expect(ids).toContain('places_locality');
    expect(ids).not.toContain('buildings');
    expect(ids).not.toContain('water');
    expect(ids).not.toContain('background');
  });

  it('схема по умолчанию без снимка', () => {
    const style = buildGoApsnyStyle('light');
    expect(style.sources.satellite).toBeUndefined();
  });
});
