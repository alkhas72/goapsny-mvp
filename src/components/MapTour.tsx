import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { calloutPlace, fitsFrame, sameRect, toFrame, type CalloutPlace } from '../utils/calloutPlace';

/**
 * Названия кружков карты (слово Алхаса 30.11).
 *
 * При первом входе путеводитель по очереди подсвечивает каждый кружок и
 * ставит рядом выноску с хвостиком к нему; касание в любом месте ведёт
 * дальше, кнопок нет. Кружок со своим окном открывает его вторым касанием. И потом при каждом нажатии на кружок название снова коротко
 * выезжает рядом, как «GoApsny» у логотипа.
 */
/** Что показать на шаге знакомства: кружок открывается и показывает своё. */
export type TourShow = 'add' | 'place' | 'search' | 'menu' | 'view' | 'cabinet';

export interface ControlName {
  selector: string;
  name: string;
  /** Одна строка в знакомстве: что человек найдёт за кружком. */
  hint: string;
  show?: TourShow;
}

// Название и строка под ним — по образцу подсказок Garmin Connect и Binance
// в Mobbin (заголовок, одна строка о том, что внутри, номер шага).
export const CONTROL_NAMES: ControlName[] = [
  {
    selector: '.map-pin-button',
    name: 'Место',
    hint: 'Цвет кружка — доступность: зелёный — можно заехать, жёлтый — частично, красный — нет.',
    show: 'place',
  },
  {
    selector: '.public-search-btn',
    name: 'Поиск',
    hint: 'Найдите место по названию или улице и отберите только доступные.',
    show: 'search',
  },
  {
    selector: '.public-top-rail [aria-label="Меню"]',
    name: 'Меню',
    hint: 'Добавить локацию, заказать мобильный пандус, сменить фон.',
    show: 'menu',
  },
  {
    selector: '.map-view-toggle',
    name: 'Вид карты',
    hint: 'Светлая или тёмная карта, объёмные дома и время суток.',
    show: 'view',
  },
  { selector: '.maplibregl-ctrl-group', name: 'Масштаб', hint: 'Приблизить или отдалить карту.' },
  { selector: '.gps-locate-btn', name: 'Где я', hint: 'Покажет на карте, где вы сейчас.' },
  {
    selector: '.lv-dome, .public-add-btn',
    name: 'Добавить место',
    hint: 'Сфотографируйте вход, и место появится на карте после проверки.',
    show: 'add',
  },
  {
    selector: '.footer-cabinet-btn',
    name: 'Кабинет',
    hint: 'Ваши добавленные места и то, что ещё на проверке.',
    show: 'cabinet',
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
  item: ControlName;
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

export function MapTour({
  items = CONTROL_NAMES,
  onShow,
  onHide,
  onDone,
}: {
  items?: ControlName[];
  onShow?: (show: TourShow, target: HTMLElement | null) => void;
  onHide?: () => void;
  onDone: () => void;
}) {
  const [index, setIndex] = useState(0);
  // Кружок шага и рамка знакомства; пока кружок не встал на место, показывать не на что.
  const [spot, setSpot] = useState<{ rect: Box; frame: { width: number; height: number } } | null>(null);
  // Сначала выноска показывает на кружок, по касанию кружок открывает своё окно.
  const [opened, setOpened] = useState(false);
  const frameRef = useRef<HTMLDivElement>(null);
  const targetRef = useRef<HTMLElement | null>(null);
  // Обработчики в ссылках: шаг срабатывает один раз на смену номера,
  // а не на каждую перерисовку карты.
  const handlers = useRef({ onShow, onHide, onDone });
  useLayoutEffect(() => {
    handlers.current = { onShow, onHide, onDone };
  });

  const done = index >= items.length;
  useEffect(() => {
    if (!done) return;
    handlers.current.onHide?.();
    markTourSeen();
    handlers.current.onDone();
  }, [done]);

  // Кружок меряется каждый кадр: карта долетает, окна закрываются, панель
  // браузера прячется, а выноска и подсветка всё это время держатся за кружок.
  useEffect(() => {
    if (done || opened) return;
    const selector = items[index].selector;
    const started = performance.now();
    let frameId = 0;
    let last: Box | null = null;
    let steady = 0;
    let shown: Box | null = null;
    let shownFrame = { width: 0, height: 0 };
    let seenAt = 0;
    targetRef.current = null;

    const tick = () => {
      frameId = requestAnimationFrame(tick);
      const frameNode = frameRef.current;
      if (!frameNode) return;
      const frameRect = frameNode.getBoundingClientRect();
      const target = pickTarget(selector, frameRect, targetRef.current);
      const now = performance.now();
      if (!target) {
        targetRef.current = null;
        last = null;
        steady = 0;
        if (shown) {
          shown = null;
          setSpot(null);
        }
        // Кружка так и нет или он не останавливается: шаг пропускается.
        if (now - (seenAt || started) > (seenAt ? WAIT_MOVING_MS : WAIT_MISSING_MS)) setIndex((i) => i + 1);
        return;
      }
      targetRef.current = target;
      if (!seenAt) seenAt = now;
      const rect = toFrame(target.getBoundingClientRect(), frameRect);
      steady = sameRect(rect, last) ? steady + 1 : 0;
      last = rect;
      if (!shown) {
        if (steady < STEADY_FRAMES) {
          if (now - seenAt > WAIT_MOVING_MS) setIndex((i) => i + 1);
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
  }, [index, items, opened, done]);

  if (done) return null;
  const item = items[index];
  const pad = 6;
  const next = () => {
    if (opened) {
      // Окно закрывается; следующий кружок подсветится, когда встанет на место.
      handlers.current.onHide?.();
      setOpened(false);
      setIndex((i) => i + 1);
      return;
    }
    // Пока кружок не найден, касание ничего не делает.
    if (!spot) return;
    if (item.show) {
      // Выноска уходит, кружок открывает своё окно; следующее касание ведёт дальше.
      setOpened(true);
      handlers.current.onShow?.(item.show, targetRef.current);
      return;
    }
    setIndex((i) => i + 1);
  };

  return createPortal(
    <div
      ref={frameRef}
      className={`map-tour${opened ? ' is-showing' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={`Знакомство с картой: ${item.name}`}
      data-step={index}
      onClick={next}
    >
      {opened || !spot ? null : (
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
