import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { PMTiles } from 'pmtiles';
import { getPmtilesUrl } from '../components/map/goapsnyBasemap';
import { LOCALITIES, type LocalityKind } from '../data/localities';

/**
 * Предполагаемый адрес по точке на карте (слово Алхаса 30.11: адрес должен
 * стоять в карточке сразу, даже если его приходится предположить).
 *
 * Сторонних сервисов нет. Улица и номер дома читаются из нашего же файла
 * плиток (данные OpenStreetMap, тот же файл рисует карту), населённый пункт
 * берётся из списка `data/localities.ts`, собранного из тех же плиток.
 * Это предположение: ближайшая подписанная улица и ближайший номер дома.
 * Человек видит его с пометкой «по карте» и правит одним касанием.
 */

export interface LatLng {
  lat: number;
  lng: number;
}

export interface AddressGuess {
  /** Строка для поля «Адрес»: «Сухум, улица Лакоба, 22». */
  text: string;
  locality: string | null;
  street: string | null;
  house: string | null;
}

/** Дорога из плитки: линии в метрах от точки, x на восток, y на юг. */
export interface NearRoad {
  name: string;
  /** Пешеходная улица или набережная: годится, когда рядом нет проезжей. */
  walk: boolean;
  lines: [number, number][][];
}

/** Адресная точка из плитки: номер дома и место в метрах от точки. */
export interface NearHouse {
  number: string;
  x: number;
  y: number;
}

export interface AddressFeatures {
  roads: NearRoad[];
  houses: NearHouse[];
}

/** Читает одну плитку; null — такой плитки в файле нет. */
export type TileReader = (z: number, x: number, y: number) => Promise<VectorTile | null>;

/** Масштаб, на котором в плитках лежат названия всех улиц и номера домов. */
export const ADDRESS_TILE_ZOOM = 15;
/** Дальше этого улица к точке уже не относится. */
const STREET_MAX_M = 70;
/** Пешеходная улица берётся только совсем рядом. */
const WALK_MAX_M = 40;
/** Номер дома дальше этого с большой вероятностью соседский. */
const HOUSE_MAX_M = 25;
/** Сколько вокруг точки просматриваем: от этого зависит, нужны ли соседние плитки. */
const SEARCH_M = Math.max(STREET_MAX_M, HOUSE_MAX_M);
const EARTH_M = 40_075_016.686;

/** Как далеко от подписи обычно тянется населённый пункт такого вида, м. */
const LOCALITY_REACH_M: Record<LocalityKind, number> = { c: 6000, t: 3000, v: 1500, h: 700 };

const ROAD_KINDS = new Set(['highway', 'major_road', 'minor_road']);

function metersBetween(a: LatLng, lat: number, lng: number): number {
  const kx = 111_320 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot((a.lng - lng) * kx, (a.lat - lat) * 110_540);
}

/**
 * Населённый пункт для точки. Точка внутри привычных границ нескольких
 * пунктов относится к тому, в чьи границы она зашла глубже: окраина Сухума
 * остаётся Сухумом, хотя подпись соседнего села ближе. Вне всяких границ
 * берётся ближайший пункт, если он не дальше двух своих радиусов.
 */
export function nearestLocality(point: LatLng): string | null {
  let inside: { name: string; depth: number } | null = null;
  let near: { name: string; meters: number } | null = null;
  for (const [name, lat, lng, kind] of LOCALITIES) {
    const meters = metersBetween(point, lat, lng);
    const reach = LOCALITY_REACH_M[kind];
    if (meters <= reach) {
      const depth = meters / reach;
      if (!inside || depth < inside.depth) inside = { name, depth };
    } else if (meters <= reach * 2 && (!near || meters < near.meters)) {
      near = { name, meters };
    }
  }
  return inside?.name ?? near?.name ?? null;
}

function segmentDistance(ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const length2 = dx * dx + dy * dy;
  // Точка в начале координат: ищем ближайшее к ней место на отрезке.
  const t = length2 === 0 ? 0 : Math.min(1, Math.max(0, -(ax * dx + ay * dy) / length2));
  return Math.hypot(ax + t * dx, ay + t * dy);
}

function roadDistance(road: NearRoad): number {
  let best = Infinity;
  for (const line of road.lines) {
    if (line.length === 1) best = Math.min(best, Math.hypot(line[0][0], line[0][1]));
    for (let i = 1; i < line.length; i++) {
      best = Math.min(best, segmentDistance(line[i - 1][0], line[i - 1][1], line[i][0], line[i][1]));
    }
  }
  return best;
}

/** Улица и номер дома по тому, что лежит рядом с точкой. */
export function pickAddress(features: AddressFeatures): { street: string | null; house: string | null } {
  let street: { name: string; meters: number } | null = null;
  let walk: { name: string; meters: number } | null = null;
  for (const road of features.roads) {
    const meters = roadDistance(road);
    if (road.walk) {
      if (meters <= WALK_MAX_M && (!walk || meters < walk.meters)) walk = { name: road.name, meters };
    } else if (meters <= STREET_MAX_M && (!street || meters < street.meters)) {
      street = { name: road.name, meters };
    }
  }
  const chosen = street ?? walk;
  if (!chosen) return { street: null, house: null };

  let house: { number: string; meters: number } | null = null;
  for (const candidate of features.houses) {
    const meters = Math.hypot(candidate.x, candidate.y);
    if (meters <= HOUSE_MAX_M && (!house || meters < house.meters)) house = { number: candidate.number, meters };
  }
  return { street: chosen.name, house: house?.number ?? null };
}

/** Доля мира по вертикали в проекции карты: 0 на севере, 1 на юге. */
function mercatorY(lat: number): number {
  const rad = (lat * Math.PI) / 180;
  return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2;
}

function tilePosition(point: LatLng, zoom: number): { x: number; y: number; metersPerTile: number } {
  const count = 2 ** zoom;
  return {
    x: ((point.lng + 180) / 360) * count,
    y: mercatorY(point.lat) * count,
    metersPerTile: (EARTH_M * Math.cos((point.lat * Math.PI) / 180)) / count,
  };
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';
}

/** Достаёт из плитки подписанные дороги и адресные точки в метрах от точки. */
export function featuresOfTile(tile: VectorTile, tileX: number, tileY: number, point: LatLng): AddressFeatures {
  const at = tilePosition(point, ADDRESS_TILE_ZOOM);
  const features: AddressFeatures = { roads: [], houses: [] };

  const roads = tile.layers.roads;
  for (let i = 0; roads && i < roads.length; i++) {
    const feature = roads.feature(i);
    const props = feature.properties;
    const name = text(props['name:ru']) || text(props.name);
    const kind = text(props.kind);
    const walk = kind === 'path';
    if (!name || feature.type !== 2 || !(walk || ROAD_KINDS.has(kind))) continue;
    const scale = at.metersPerTile / feature.extent;
    const toMeters = (p: { x: number; y: number }): [number, number] => [
      (tileX - at.x) * at.metersPerTile + p.x * scale,
      (tileY - at.y) * at.metersPerTile + p.y * scale,
    ];
    features.roads.push({ name, walk, lines: feature.loadGeometry().map((line) => line.map(toMeters)) });
  }

  const buildings = tile.layers.buildings;
  for (let i = 0; buildings && i < buildings.length; i++) {
    const feature = buildings.feature(i);
    const number = text(feature.properties.addr_housenumber);
    if (!number || feature.type !== 1) continue;
    const scale = at.metersPerTile / feature.extent;
    for (const ring of feature.loadGeometry()) {
      for (const p of ring) {
        features.houses.push({
          number,
          x: (tileX - at.x) * at.metersPerTile + p.x * scale,
          y: (tileY - at.y) * at.metersPerTile + p.y * scale,
        });
      }
    }
  }
  return features;
}

let ownArchive: PMTiles | null = null;

/** Плитка из файла, которым рисуется карта. */
const readOwnTile: TileReader = async (z, x, y) => {
  ownArchive ??= new PMTiles(getPmtilesUrl());
  const tile = await ownArchive.getZxy(z, x, y);
  return tile ? new VectorTile(new PbfReader(new Uint8Array(tile.data))) : null;
};

/**
 * Предполагаемый адрес точки или null, когда предположить нечего.
 * Не бросает: без связи или вне покрытия плиток остаётся населённый пункт.
 */
export async function guessAddress(point: LatLng, readTile: TileReader = readOwnTile): Promise<AddressGuess | null> {
  if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return null;
  const locality = nearestLocality(point);

  const at = tilePosition(point, ADDRESS_TILE_ZOOM);
  const reach = SEARCH_M / at.metersPerTile;
  const merged: AddressFeatures = { roads: [], houses: [] };
  // Точка у края плитки: улица может лежать в соседней.
  for (let x = Math.floor(at.x - reach); x <= Math.floor(at.x + reach); x++) {
    for (let y = Math.floor(at.y - reach); y <= Math.floor(at.y + reach); y++) {
      try {
        const tile = await readTile(ADDRESS_TILE_ZOOM, x, y);
        if (!tile) continue;
        const found = featuresOfTile(tile, x, y, point);
        merged.roads.push(...found.roads);
        merged.houses.push(...found.houses);
      } catch {
        // Плитка не прочиталась: адрес соберём из того, что есть.
      }
    }
  }

  const { street, house } = pickAddress(merged);
  const parts = [locality, street, house].filter((part): part is string => !!part);
  if (parts.length === 0) return null;
  return { text: parts.join(', '), locality, street, house };
}
