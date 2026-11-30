import { useCallback, useEffect, useLayoutEffect, useState } from 'react';

/**
 * Названия кружков карты (слово Алхаса 30.11).
 *
 * При первом входе путеводитель по очереди подсвечивает каждый кружок и
 * выдвигает рядом его название; касание в любом месте ведёт к следующему,
 * кнопок нет. И потом при каждом нажатии на кружок название снова коротко
 * выезжает рядом, как «GoApsny» у логотипа.
 */
export interface ControlName {
  selector: string;
  name: string;
}

export const CONTROL_NAMES: ControlName[] = [
  { selector: '.lv-dome, .public-add-btn', name: 'Добавить место' },
  { selector: '.map-pin-button', name: 'Место: цвет — доступность' },
  { selector: '.public-search-btn', name: 'Поиск' },
  { selector: '.public-top-rail [aria-label="Меню"]', name: 'Меню' },
  { selector: '.map-view-toggle', name: 'Вид карты' },
  { selector: '.maplibregl-ctrl-group', name: 'Масштаб' },
  { selector: '.gps-locate-btn', name: 'Где я' },
  { selector: '.footer-cabinet-btn', name: 'Кабинет' },
];

const STORAGE_KEY = 'goapsny_tour_v1';

export function hasSeenTour(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'done';
  } catch {
    return true;
  }
}

function markTourSeen(): void {
  try {
    localStorage.setItem(STORAGE_KEY, 'done');
  } catch {
    // без памяти устройства путеводитель просто покажется снова
  }
}

function visible(selector: string): HTMLElement | null {
  const nodes = Array.from(document.querySelectorAll<HTMLElement>(selector));
  return nodes.find((node) => node.getBoundingClientRect().width > 0) ?? null;
}

/** Куда выдвинуть название: от правого столбика влево, от левого вправо, над серединой. */
export function labelPlace(rect: DOMRect | { top: number; left: number; width: number; height: number }, viewport: number) {
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  if (cx > viewport * 0.62) return { side: 'left' as const, style: { top: cy, right: viewport - rect.left + 10 } };
  if (cx < viewport * 0.38) return { side: 'right' as const, style: { top: cy, left: rect.left + rect.width + 10 } };
  return { side: 'top' as const, style: { top: rect.top - 10, left: cx } };
}

interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

function NameTag({ rect, name }: { rect: Box; name: string }) {
  const place = labelPlace(rect, window.innerWidth);
  return (
    <span className={`map-name-tag is-${place.side}`} style={place.style}>
      {name}
    </span>
  );
}

export function MapTour({ items = CONTROL_NAMES, onDone }: { items?: ControlName[]; onDone: () => void }) {
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<Box | null>(null);

  const finish = useCallback(() => {
    markTourSeen();
    onDone();
  }, [onDone]);

  useLayoutEffect(() => {
    if (index >= items.length) {
      finish();
      return;
    }
    const target = visible(items[index].selector);
    if (!target) {
      setIndex((i) => i + 1);
      return;
    }
    const r = target.getBoundingClientRect();
    setRect({ top: r.top, left: r.left, width: r.width, height: r.height });
  }, [index, items, finish]);

  if (!rect || index >= items.length) return null;
  const pad = 6;

  return (
    <div
      className="map-tour"
      role="dialog"
      aria-modal="true"
      aria-label={`Знакомство с картой: ${items[index].name}`}
      onClick={() => setIndex((i) => i + 1)}
    >
      <div
        className="map-tour-ring"
        style={{ top: rect.top - pad, left: rect.left - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }}
        aria-hidden="true"
      />
      <NameTag key={index} rect={rect} name={items[index].name} />
    </div>
  );
}

/** Название кружка коротко выезжает при каждом нажатии на него. */
export function ControlNameTips({ items = CONTROL_NAMES }: { items?: ControlName[] }) {
  const [tip, setTip] = useState<{ rect: Box; name: string; at: number } | null>(null);

  useEffect(() => {
    const onDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target || target.closest('.map-tour')) return;
      for (const item of items) {
        const hit = target.closest<HTMLElement>(item.selector);
        if (hit) {
          const r = hit.getBoundingClientRect();
          setTip({ rect: { top: r.top, left: r.left, width: r.width, height: r.height }, name: item.name, at: Date.now() });
          return;
        }
      }
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [items]);

  useEffect(() => {
    if (!tip) return;
    const id = window.setTimeout(() => setTip(null), 1400);
    return () => window.clearTimeout(id);
  }, [tip]);

  if (!tip) return null;
  return (
    <div className="map-name-tips" aria-hidden="true">
      <NameTag key={tip.at} rect={tip.rect} name={tip.name} />
    </div>
  );
}
