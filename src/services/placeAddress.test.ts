// @vitest-environment node
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { PMTiles } from 'pmtiles';
import { describe, expect, it, vi } from 'vitest';
import { guessAddress, nearestLocality, pickAddress, type NearRoad, type TileReader } from './placeAddress';

// Типов Node в сборке приложения нет: берём из модуля только то, чем читаем файл.
const nodeFs = 'node:fs';
const fs = (await import(/* @vite-ignore */ nodeFs)) as {
  openSync(path: string, flags: string): number;
  readSync(fd: number, buffer: Uint8Array, offset: number, length: number, position: number): number;
};

/** Плитки читаются из того же файла, которым рисуется карта. */
function fileReader(): TileReader {
  const file = 'public/tiles/abkhazia.pmtiles';
  const fd = fs.openSync(file, 'r');
  const archive = new PMTiles({
    getKey: () => file,
    getBytes: async (offset: number, length: number) => {
      const bytes = new Uint8Array(length);
      fs.readSync(fd, bytes, 0, length, offset);
      return { data: bytes.buffer };
    },
  });
  return async (z, x, y) => {
    const tile = await archive.getZxy(z, x, y);
    return tile ? new VectorTile(new PbfReader(new Uint8Array(tile.data))) : null;
  };
}

const SUKHUM_CENTRE = { lat: 43.0031, lng: 41.0189 };
const OPEN_SEA = { lat: 42.9, lng: 40.9 };

/** Прямая улица с запада на восток в `south` метрах южнее точки. */
const road = (name: string, south: number, walk = false): NearRoad => ({
  name,
  walk,
  lines: [
    [
      [-200, south],
      [200, south],
    ],
  ],
});

describe('pickAddress: улица и дом из того, что рядом', () => {
  it('берёт ближайшую подписанную улицу', () => {
    const found = pickAddress({ roads: [road('улица Лакоба', 40), road('проспект Леона', 12)], houses: [] });
    expect(found).toEqual({ street: 'проспект Леона', house: null });
  });

  it('улица дальше 70 метров к точке не относится', () => {
    expect(pickAddress({ roads: [road('улица Лакоба', 90)], houses: [] })).toEqual({ street: null, house: null });
  });

  it('пешеходная улица годится, только когда проезжей рядом нет', () => {
    const walk = road('Набережная Махаджиров', 10, true);
    expect(pickAddress({ roads: [walk, road('улица Лакоба', 60)], houses: [] }).street).toBe('улица Лакоба');
    expect(pickAddress({ roads: [walk], houses: [] }).street).toBe('Набережная Махаджиров');
    expect(pickAddress({ roads: [road('Тропа', 55, true)], houses: [] }).street).toBeNull();
  });

  it('номер дома берётся у ближайшей адресной точки не дальше 25 метров', () => {
    const roads = [road('улица Лакоба', 15)];
    const houses = [
      { number: '24', x: 18, y: -9 },
      { number: '22', x: 4, y: -6 },
      { number: '31а', x: 60, y: 10 },
    ];
    expect(pickAddress({ roads, houses })).toEqual({ street: 'улица Лакоба', house: '22' });
    expect(pickAddress({ roads, houses: [{ number: '31а', x: 60, y: 10 }] }).house).toBeNull();
  });

  it('номер дома без улицы не предлагается', () => {
    expect(pickAddress({ roads: [], houses: [{ number: '22', x: 4, y: -6 }] })).toEqual({ street: null, house: null });
  });
});

describe('nearestLocality: населённый пункт по точке', () => {
  it('центр Сухума — Сухум, центр Гагры — Гагра', () => {
    expect(nearestLocality(SUKHUM_CENTRE)).toBe('Сухум');
    expect(nearestLocality({ lat: 43.28, lng: 40.27 })).toBe('Гагра');
  });

  it('окраина города остаётся городом, хотя подпись соседнего села ближе', () => {
    // 3,7 км от центра Сухума и 1,2 км от подписи села Кяласур.
    expect(nearestLocality({ lat: 42.9875, lng: 41.059 })).toBe('Сухум');
  });

  it('у самой подписи села — село', () => {
    expect(nearestLocality({ lat: 43.143, lng: 40.6157 })).toBe('Лыхны');
  });

  it('в открытом море населённого пункта нет', () => {
    expect(nearestLocality(OPEN_SEA)).toBeNull();
  });
});

describe('guessAddress: предполагаемый адрес из нашего файла плиток', () => {
  it('в центре Сухума называет город и улицу', async () => {
    const guess = await guessAddress(SUKHUM_CENTRE, fileReader());
    expect(guess?.locality).toBe('Сухум');
    expect(guess?.street).toBeTruthy();
    expect(guess?.text.startsWith(`Сухум, ${guess?.street}`)).toBe(true);
  });

  it('там, где в данных есть номера домов, называет и дом', async () => {
    const guess = await guessAddress({ lat: 43.28, lng: 40.27 }, fileReader());
    expect(guess?.locality).toBe('Гагра');
    expect(guess?.house).toMatch(/^\d/);
    expect(guess?.text).toBe(`Гагра, ${guess?.street}, ${guess?.house}`);
  });

  it('в открытом море предположить нечего', async () => {
    expect(await guessAddress(OPEN_SEA, fileReader())).toBeNull();
  });

  it('плитки не прочитались: остаётся населённый пункт, ошибки наружу нет', async () => {
    const failing: TileReader = vi.fn().mockRejectedValue(new Error('offline'));
    expect(await guessAddress(SUKHUM_CENTRE, failing)).toEqual({
      text: 'Сухум',
      locality: 'Сухум',
      street: null,
      house: null,
    });
    expect(failing).toHaveBeenCalled();
  });

  it('точка без координат адреса не даёт', async () => {
    const reader = vi.fn();
    expect(await guessAddress({ lat: Number.NaN, lng: 41 }, reader)).toBeNull();
    expect(reader).not.toHaveBeenCalled();
  });
});
