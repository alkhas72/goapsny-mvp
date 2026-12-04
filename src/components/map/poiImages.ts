/**
 * Значки заведений на подложке: круглая плашка спокойного цвета и контур
 * значка внутри. Картинку рисуем сами в момент, когда карта её просит
 * (`styleimagemissing`), поэтому свой спрайт не нужен, а цвета следуют за
 * видом карты: они записаны в имени картинки (`poiImageId`).
 */
import type { Map as MapLibre } from 'maplibre-gl';
import { POI_GLYPHS, type GlyphShape } from './poiGlyphs';
import { parsePoiImageId, type PoiImageSpec } from './poiKinds';

/** Размер плашки в точках экрана и плотность картинки. */
export const POI_BADGE_SIZE = 20;
const PIXEL_RATIO = 3;
const GLYPH_SIZE = 12;
const GLYPH_STROKE = 2.3;

function drawShape(ctx: CanvasRenderingContext2D, [tag, attrs]: GlyphShape): void {
  const n = (key: string) => Number(attrs[key] ?? 0);
  if (tag === 'path') {
    ctx.stroke(new Path2D(attrs.d));
    return;
  }
  ctx.beginPath();
  if (tag === 'circle') {
    ctx.arc(n('cx'), n('cy'), n('r'), 0, Math.PI * 2);
  } else if (tag === 'rect') {
    ctx.roundRect(n('x'), n('y'), n('width'), n('height'), n('rx'));
  }
  ctx.stroke();
}

/** Картинка значка; null, когда рисовать негде (нет canvas) или значок неизвестен. */
export function drawPoiImage(spec: PoiImageSpec): ImageData | null {
  const shapes = POI_GLYPHS[spec.icon];
  if (!shapes || typeof document === 'undefined') return null;
  const side = POI_BADGE_SIZE * PIXEL_RATIO;
  const canvas = document.createElement('canvas');
  canvas.width = side;
  canvas.height = side;
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof Path2D === 'undefined') return null;

  ctx.fillStyle = spec.background;
  ctx.beginPath();
  ctx.arc(side / 2, side / 2, side / 2 - PIXEL_RATIO * 0.5, 0, Math.PI * 2);
  ctx.fill();

  const scale = (GLYPH_SIZE * PIXEL_RATIO) / 24;
  const offset = (side - GLYPH_SIZE * PIXEL_RATIO) / 2;
  ctx.translate(offset, offset);
  ctx.scale(scale, scale);
  ctx.strokeStyle = spec.glyph;
  ctx.lineWidth = GLYPH_STROKE;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const shape of shapes) drawShape(ctx, shape);

  return ctx.getImageData(0, 0, side, side);
}

/** Карта просит картинку по имени — рисуем и отдаём. Чужие имена не трогаем. */
export function attachPoiImages(map: MapLibre): void {
  map.on('styleimagemissing', (event) => {
    const spec = parsePoiImageId(event.id);
    if (!spec || map.hasImage(event.id)) return;
    const image = drawPoiImage(spec);
    if (image) map.addImage(event.id, image, { pixelRatio: PIXEL_RATIO });
  });
}
