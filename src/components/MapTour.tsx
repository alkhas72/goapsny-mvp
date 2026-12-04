import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { calloutPlace, fitsFrame, sameRect, toFrame, type CalloutPlace } from '../utils/calloutPlace';

/**
 * Знакомство с картой и названия кружков.
 *
 * При первом входе знакомство показывает три зоны экрана, по одной выноске
 * с хвостиком на зону; касание в любом месте ведёт дальше, кнопок нет
 * (слова Алхаса 30.11 и 3.12). И потом при каждом нажатии на кружок его
 * название коротко выезжает рядом, как «GoApsny» у логотипа.
 */
export interface ControlName {
  selector: string;
  name: string;
}

// Название кружка коротко выезжает при нажатии на него.
export const CONTROL_NAMES: ControlName[] = [
  { selector: '.map-pin-button', name: 'Место' },
  { selector: '.public-search-btn', name: 'Поиск' },
  { selector: '.public-top-rail [aria-label="Меню"]', name: 'Меню' },
  { selector: '.map-view-toggle', name: 'Вид карты' },
  { selector: '.maplibregl-ctrl-group', name: 'Масштаб' },
  { selector: '.gps-locate-btn', name: 'Найти себя' },
  { selector: '.lv-dome, .public-add-btn', name: 'Добавить место' },
  { selector: '.footer-cabinet-btn', name: 'Кабинет' },
];

/** Один вывод знакомства: зона экрана целиком, а не отдельный кружок. */
export interface TourStep {
  /** Кружки зоны: подсветка обнимает все, что видны. */
  selectors: string[];
  name: string;
  hint: string;
}

// Алхас, 3.12: не больше трёх-четырёх выводов, родственное вместе. Три зоны
// экрана: слева цвета, внизу действия, вверху поиск и настройки. Образцы в
// Mobbin: MD Vinyl и monday.com (три шага со счётчиком), Grab (одна выноска
// на группу кнопок).
export const TOUR_STEPS: TourStep[] = [
  {
    // Алхас, 3.12: «найти себя» вместе с плюсом и минусом, отдельным выводом
    // и первым: без геолокации человек себя на карте не увидит.
    selectors: ['.gps-locate-btn', '.maplibregl-ctrl-bottom-right .maplibregl-ctrl-group'],
    name: 'Найти себя',
    hint: 'Разрешите геолокацию, и карта покажет, где вы. Плюс и минус меняют масштаб.',
  },
  {
    selectors: ['.map-legend-light', '.map-legend-ramp'],
    // Алхас, 3.12: «просто светофор», слова те же, что у меток; коротко.
    name: 'Светофор',
    hint: 'Зелёный — доступно\nЖёлтый — частично доступно\nКрасный — недоступно\nПурпурный — приставной пандус',
  },
  {
    // Алхас, 3.12: добавление связано с кабинетом, «где я» сюда не входит.
    selectors: ['.lv-dome, .public-add-btn', '.footer-cabinet-btn'],
    name: 'Добавить место',
    hint: 'Сфотографируйте вход, и место появится на карте. Слева кабинет: там остаются все места, которые вы добавили.',
  },
  {
    selectors: ['.public-search-btn', '.public-top-rail [aria-label="Меню"]', '.map-view-toggle'],
    name: 'Поиск, меню, вид карты',
    hint: 'Найдите место по названию или улице, закажите пандус, смените вид карты.',
  },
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

/** Сколько кадров подряд кружок должен простоять на месте, прежде чем на него показать. */
const STEADY_FRAMES = 6;
/** Сколько ждать кружок, которого нет на экране, и кружок, который не останавливается. */
const WAIT_MISSING_MS = 2500;
const WAIT_MOVING_MS = 6000;

/** Кружок не закрыт другим окном: в его центре лежит он сам (рамка знакомства не в счёт). */
function uncovered(node: HTMLElement, rect: DOMRect): boolean {
  if (typeof document.elementsFromPoint !== 'function') return true;
  const stack = document.elementsFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
  const top = stack.find((el) => !el.closest('.map-tour, .map-name-tips'));
  return !top || node.contains(top) || top.contains(node);
}

/**
 * Кружок шага: виден целиком, ничем не закрыт; из нескольких (метки мест)
 * берётся ближний к середине экрана. Уже выбранный держится, пока годится.
 */
function pickTarget(selector: string, frame: DOMRect, keep: HTMLElement | null): HTMLElement | null {
  const fits = (node: HTMLElement) => {
    if (!node.isConnected) return false;
    const r = node.getBoundingClientRect();
    return fitsFrame(toFrame(r, frame), frame) && uncovered(node, r);
  };
  if (keep && keep.matches(selector) && fits(keep)) return keep;
  let best: HTMLElement | null = null;
  let bestGap = Infinity;
  for (const node of Array.from(document.querySelectorAll<HTMLElement>(selector))) {
    if (!fits(node)) continue;
    const r = node.getBoundingClientRect();
    const gap = Math.hypot(
      r.left + r.width / 2 - (frame.left + frame.width / 2),
      r.top + r.height / 2 - (frame.top + frame.height / 2),
    );
    if (gap < bestGap) {
      best = node;
      bestGap = gap;
    }
  }
  return best;
}

/** Зона шага: прямоугольник, который обнимает все её кружки на экране. */
function zoneRect(selectors: string[], frame: DOMRect): Box | null {
  let box: Box | null = null;
  for (const selector of selectors) {
    const node = pickTarget(selector, frame, null);
    if (!node) continue;
    const r = toFrame(node.getBoundingClientRect(), frame);
    if (!box) {
      box = r;
      continue;
    }
    const left = Math.min(box.left, r.left);
    const top = Math.min(box.top, r.top);
    box = {
      left,
      top,
      width: Math.max(box.left + box.width, r.left + r.width) - left,
      height: Math.max(box.top + box.height, r.top + r.height) - top,
    };
  }
  return box;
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

function NameTag({ rect, name, viewport }: { rect: Box; name: string; viewport: number }) {
  const place = labelPlace(rect, viewport);
  return (
    <span className={`map-name-tag is-${place.side}`} style={place.style}>
      {name}
    </span>
  );
}

/** Выноска шага: название, строка о том, что внутри, номер шага и хвостик к кружку. */
function TourCard({
  item,
  step,
  total,
  rect,
  frame,
}: {
  item: { name: string; hint: string };
  step: number;
  total: number;
  rect: Box;
  frame: { width: number; height: number };
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [place, setPlace] = useState<CalloutPlace | null>(null);

  // Высота выноски зависит от текста: место считается по уже отрисованной.
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    setPlace(calloutPlace(rect, frame, { width: node.offsetWidth, height: node.offsetHeight }));
  }, [rect, frame, item]);

  const tailStyle = !place
    ? undefined
    : place.side === 'below' || place.side === 'above'
      ? { left: place.tail }
      : { top: place.tail };

  return (
    <span
      ref={ref}
      className={`map-tour-card${place ? ` is-${place.side}` : ' is-measuring'}`}
      style={place ? { left: place.left, top: place.top } : undefined}
    >
      <i className="map-tour-tail" style={tailStyle} aria-hidden="true" />
      <b>{item.name}</b>
      <span>{item.hint}</span>
      <small>
        {step} из {total}
      </small>
    </span>
  );
}

export function MapTour({ items = TOUR_STEPS, onDone }: { items?: TourStep[]; onDone: () => void }) {
  const [index, setIndex] = useState(0);
  // Зона шага и рамка знакомства; пока зона не встала на место, показывать не на что.
  const [spot, setSpot] = useState<{ rect: Box; frame: { width: number; height: number } } | null>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const onDoneRef = useRef(onDone);
  useLayoutEffect(() => {
    onDoneRef.current = onDone;
  });

  const done = index >= items.length;
  useEffect(() => {
    if (!done) return;
    markTourSeen();
    onDoneRef.current();
  }, [done]);

  // Зона меряется каждый кадр: карта долетает, панель браузера прячется,
  // а выноска и подсветка всё это время держатся за свои кружки.
  useEffect(() => {
    if (done) return;
    const selectors = items[index].selectors;
    const started = performance.now();
    let frameId = 0;
    let last: Box | null = null;
    let steady = 0;
    let shown: Box | null = null;
    let shownFrame = { width: 0, height: 0 };

    const tick = () => {
      frameId = requestAnimationFrame(tick);
      const frameNode = frameRef.current;
      if (!frameNode) return;
      const frameRect = frameNode.getBoundingClientRect();
      const rect = zoneRect(selectors, frameRect);
      if (!rect) {
        last = null;
        steady = 0;
        if (shown) {
          shown = null;
          setSpot(null);
        }
        // Зоны так и нет на экране: шаг пропускается.
        if (performance.now() - started > WAIT_MISSING_MS) setIndex((i) => i + 1);
        return;
      }
      steady = sameRect(rect, last) ? steady + 1 : 0;
      last = rect;
      if (!shown) {
        if (steady < STEADY_FRAMES) {
          if (performance.now() - started > WAIT_MOVING_MS) setIndex((i) => i + 1);
          return;
        }
      } else if (sameRect(rect, shown) && frameRect.width === shownFrame.width && frameRect.height === shownFrame.height) {
        return;
      }
      shown = rect;
      shownFrame = { width: frameRect.width, height: frameRect.height };
      setSpot({ rect, frame: shownFrame });
    };
    frameId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frameId);
      setSpot(null);
    };
  }, [index, items, done]);

  if (done) return null;
  const item = items[index];
  const pad = 6;

  return createPortal(
    <div
      ref={frameRef}
      className="map-tour"
      role="dialog"
      aria-modal="true"
      aria-label={`Знакомство с картой: ${item.name}`}
      data-step={index}
      // Пока зона не найдена, касание ничего не делает; дальше одно касание — один шаг.
      onClick={() => spot && setIndex((i) => i + 1)}
    >
      {spot && (
        <>
          <div
            className="map-tour-ring"
            style={{
              top: spot.rect.top - pad,
              left: spot.rect.left - pad,
              width: spot.rect.width + pad * 2,
              height: spot.rect.height + pad * 2,
            }}
            aria-hidden="true"
          />
          <TourCard key={index} item={item} step={index + 1} total={items.length} rect={spot.rect} frame={spot.frame} />
        </>
      )}
    </div>,
    document.body,
  );
}

/** Название кружка коротко выезжает при каждом нажатии на него. */
export function ControlNameTips({ items = CONTROL_NAMES }: { items?: ControlName[] }) {
  const [tip, setTip] = useState<{ rect: Box; name: string; at: number; viewport: number } | null>(null);
  const frameRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target || target.closest('.map-tour')) return;
      for (const item of items) {
        const hit = target.closest<HTMLElement>(item.selector);
        if (hit) {
          const frame = frameRef.current?.getBoundingClientRect();
          if (!frame) return;
          setTip({ rect: toFrame(hit.getBoundingClientRect(), frame), name: item.name, at: Date.now(), viewport: frame.width });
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

  // Рамка стоит всегда: название ставится внутри неё, в её же координатах.
  return createPortal(
    <div ref={frameRef} className="map-name-tips" aria-hidden="true">
      {tip && <NameTag key={tip.at} rect={tip.rect} name={tip.name} viewport={tip.viewport} />}
    </div>,
    document.body,
  );
}
