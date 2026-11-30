#!/usr/bin/env node
/**
 * Список населённых пунктов для предполагаемого адреса на экране «Новый объект».
 *
 * Берёт подписи городов, посёлков, сёл и хуторов из нашего же файла плиток
 * (public/tiles/abkhazia.pmtiles, данные OpenStreetMap) и пишет их в
 * src/data/localities.ts. Запускать после пересборки плиток:
 *
 *   node scripts/build-localities.mjs
 *
 * Сторонних сервисов нет: адрес по точке считается на устройстве.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { PMTiles } from 'pmtiles';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tilesPath = path.join(root, 'public/tiles/abkhazia.pmtiles');
const outPath = path.join(root, 'src/data/localities.ts');

/** Какие подписи считаются населённым пунктом и как они кодируются в списке. */
const KIND = { city: 'c', town: 't', village: 'v', hamlet: 'h' };
/** Масштабы, на которых подписи лежат в плитках: крупные с 10-го, хутора с 13-го. */
const ZOOMS = [10, 13];
/** Одна и та же подпись на соседних плитках: ближе этого расстояния это дубль. */
const SAME_PLACE_M = 500;

const fd = fs.openSync(tilesPath, 'r');
const archive = new PMTiles({
  getKey: () => tilesPath,
  getBytes: async (offset, length) => {
    const buffer = Buffer.alloc(length);
    fs.readSync(fd, buffer, 0, length, offset);
    return { data: buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + length) };
  },
});

const header = await archive.getHeader();
const lonToX = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z);
const latToY = (lat, z) =>
  Math.floor(((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z);

function metersBetween(a, b) {
  const kx = 111_320 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot((a.lng - b.lng) * kx, (a.lat - b.lat) * 110_540);
}

const found = [];
for (const z of ZOOMS) {
  for (let x = lonToX(header.minLon, z); x <= lonToX(header.maxLon, z); x++) {
    for (let y = latToY(header.maxLat, z); y <= latToY(header.minLat, z); y++) {
      const tile = await archive.getZxy(z, x, y);
      if (!tile) continue;
      const places = new VectorTile(new PbfReader(new Uint8Array(tile.data))).layers.places;
      if (!places) continue;
      for (let i = 0; i < places.length; i++) {
        const feature = places.feature(i);
        const props = feature.properties;
        const kind = props.kind === 'locality' ? KIND[props.kind_detail] : undefined;
        const name = String(props['name:ru'] ?? props.name ?? '').trim();
        if (!kind || !name) continue;
        const [lng, lat] = feature.toGeoJSON(x, y, z).geometry.coordinates;
        const item = { name, lat, lng, kind };
        if (found.some((other) => other.name === name && metersBetween(other, item) < SAME_PLACE_M)) continue;
        found.push(item);
      }
    }
  }
}
fs.closeSync(fd);

const order = 'ctvh';
found.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.name.localeCompare(b.name, 'ru') || a.lat - b.lat);

const rows = found.map((p) => `  [${JSON.stringify(p.name)}, ${p.lat.toFixed(4)}, ${p.lng.toFixed(4)}, '${p.kind}'],`);
const text = `/**
 * Населённые пункты из нашего файла плиток (данные OpenStreetMap).
 * Файл собран скриптом scripts/build-localities.mjs, руками не править.
 * Запись: название, широта, долгота, вид (c город, t посёлок или малый город, v село, h хутор).
 */
export type LocalityKind = 'c' | 't' | 'v' | 'h';
export type LocalityRow = readonly [name: string, lat: number, lng: number, kind: LocalityKind];

export const LOCALITIES: readonly LocalityRow[] = [
${rows.join('\n')}
];
`;
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, text);
const count = (kind) => found.filter((p) => p.kind === kind).length;
console.log(`localities: ${found.length} (города ${count('c')}, посёлки ${count('t')}, сёла ${count('v')}, хутора ${count('h')}) → ${path.relative(root, outPath)}`);
