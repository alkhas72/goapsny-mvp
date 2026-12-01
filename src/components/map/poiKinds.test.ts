import { describe, expect, it } from 'vitest';
import { PLACE_TYPES } from '../../shared/placeTypes';
import { buildGoApsnyStyle, POI_FIRST_ZOOM } from './goapsnyBasemap';
import { POI_GLYPHS } from './poiGlyphs';
import { NATURE_KINDS, POI_ICON_BY_KIND, POI_ICONS, POI_KINDS, parsePoiImageId, poiImageId } from './poiKinds';

describe('значки заведений', () => {
  it('у каждого значка есть контур', () => {
    for (const icon of POI_ICONS) expect(POI_GLYPHS[icon], icon).toBeDefined();
  });

  it('типы классификатора, которые есть в файле карты, показаны значком', () => {
    // Вид в файле карты равен значению тега OSM, как slug в классификаторе.
    const missing = PLACE_TYPES.map((type) => type.slug).filter(
      (slug) => !POI_ICON_BY_KIND[slug] && !NATURE_KINDS.includes(slug),
    );
    expect(missing).toEqual([]);
  });

  it('природа и заведения не пересекаются', () => {
    expect(POI_KINDS.filter((kind) => NATURE_KINDS.includes(kind))).toEqual([]);
  });

  it('имя картинки несёт значок и два цвета', () => {
    const id = poiImageId('coffee', '#6e6e6e', '#FFFFFF');
    expect(parsePoiImageId(id)).toEqual({ icon: 'coffee', background: '#6e6e6e', glyph: '#FFFFFF' });
    expect(parsePoiImageId('pois')).toBeNull();
    expect(parsePoiImageId('gopoi|coffee')).toBeNull();
  });
});

describe('слой заведений в стиле карты', () => {
  type Symbol = { type: string; filter?: unknown; layout: Record<string, unknown> };
  const find = (theme: 'light' | 'dark', id: string) =>
    buildGoApsnyStyle(theme).layers.find((layer) => layer.id === id) as unknown as Symbol | undefined;
  const layerOf = (theme: 'light' | 'dark') => find(theme, 'pois_places');

  it('стоит сразу над тихими подписями природы и берёт данные из pois', () => {
    const style = buildGoApsnyStyle('light');
    const ids = style.layers.map((layer) => layer.id);
    expect(ids.indexOf('pois_places')).toBe(ids.indexOf('pois') + 1);
    const layer = layerOf('light');
    expect(layer).toMatchObject({ type: 'symbol', 'source-layer': 'pois', minzoom: POI_FIRST_ZOOM });
  });

  it('показывает аптеки, банки и гостиницы, которых раньше не было', () => {
    const filter = JSON.stringify(layerOf('light')?.filter);
    for (const kind of ['pharmacy', 'bank', 'hotel', 'hospital', 'fuel']) expect(filter).toContain(`"${kind}"`);
  });

  it('значок остаётся, когда названию не хватило места', () => {
    const layout = layerOf('light')!.layout;
    expect(layout['text-optional']).toBe(true);
    expect(JSON.stringify(layout['icon-image'])).toContain('gopoi|pill|');
  });

  it('ночью цвета значков другие, чем днём', () => {
    const image = (theme: 'light' | 'dark') =>
      JSON.stringify(layerOf(theme)!.layout['icon-image']);
    expect(image('light')).not.toBe(image('dark'));
  });

  it('тихая подпись осталась только у природы', () => {
    const quiet = find('light', 'pois');
    const filter = JSON.stringify(quiet?.filter);
    expect(filter).toContain('"beach"');
    expect(filter).not.toContain('"cafe"');
  });
});
