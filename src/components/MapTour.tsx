import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * Названия кружков карты (слово Алхаса 30.11).
 *
 * При первом входе путеводитель по очереди подсвечивает каждый кружок и
 * выдвигает рядом его название; касание в любом месте ведёт к следующему,
 * кнопок нет. И потом при каждом нажатии на кружок название снова коротко
 * выезжает рядом, как «GoApsny» у логотипа.
 */
/** Что показать на шаге знакомства: кружок открывается и показывает своё. */
export type TourShow = 'add' | 'place' | 'search' | 'menu' | 'view' | 'cabinet';

export interface ControlName {
  selector: string;
  name: string;
  show?: TourShow;
}

export const CONTROL_NAMES: ControlName[] = [
  { selector: '.map-pin-button', name: 'Место: цвет — доступность', show: 'place' },
  { selector: '.public-search-btn', name: 'Поиск', show: 'search' },
  { selector: '.public-top-rail [aria-label="Меню"]', name: 'Меню', show: 'menu' },
  { selector: '.map-view-toggle', name: 'Вид карты', show: 'view' },
  { selector: '.maplibregl-ctrl-group', name: 'Масштаб' },
  { selector: '.gps-locate-btn', name: 'Где я' },
  { selector: '.lv-dome, .public-add-btn', name: 'Добавить место', show: 'add' },
  { selector: '.footer-cabinet-btn', name: 'Кабинет', show: 'cabinet' },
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

export function MapTour({
  items = CONTROL_NAMES,
  onShow,
  onHide,
  onDone,
}: {
  items?: ControlName[];
  onShow?: (show: TourShow) => void;
  onHide?: () => void;
  onDone: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<Box | null>(null);
  // Обработчики в ссылках: шаг срабатывает один раз на смену номера,
  // а не на каждую перерисовку карты.
  const handlers = useRef({ onShow, onHide, onDone });
  useLayoutEffect(() => {
    handlers.current = { onShow, onHide, onDone };
  });

  const finish = useCallback(() => {
    handlers.current.onHide?.();
    markTourSeen();
    handlers.current.onDone();
  }, []);

  useLayoutEffect(() => {
    if (index >= items.length) {
      finish();
      return;
    }
    const target = visible(items[index].selector);
    if (!target) {
      // Кружка нет на экране: шаг пропускается.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setIndex((i) => i + 1);
      return;
    }
    // Рамка подсветки меряется по самому кружку на экране.
    const r = target.getBoundingClientRect();
    setRect({ top: r.top, left: r.left, width: r.width, height: r.height });
    const show = items[index].show;
    if (show) handlers.current.onShow?.(show);
  }, [index, items, finish]);

  if (!rect || index >= items.length) return null;
  const item = items[index];
  const pad = 6;
  const next = () => {
    if (item.show) handlers.current.onHide?.();
    // Окно закрывается, следующий кружок подсвечивается после его ухода.
    window.setTimeout(() => setIndex((i) => i + 1), item.show ? 260 : 0);
  };

  return (
    <div
      className={`map-tour${item.show ? ' is-showing' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={`Знакомство с картой: ${item.name}`}
      data-step={index}
      onClick={next}
    >
      {item.show ? (
        <span key={index} className="map-name-tag is-banner">
          {item.name}
        </span>
      ) : (
        <>
          <div
            className="map-tour-ring"
            style={{ top: rect.top - pad, left: rect.left - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }}
            aria-hidden="true"
          />
          <NameTag key={index} rect={rect} name={item.name} />
        </>
      )}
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
