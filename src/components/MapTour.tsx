import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { calloutPlace, type CalloutPlace } from '../utils/calloutPlace';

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

/** Выноска шага: название, строка о том, что внутри, номер шага и хвостик к кружку. */
function TourCard({ item, step, total, rect }: { item: ControlName; step: number; total: number; rect: Box }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [place, setPlace] = useState<CalloutPlace | null>(null);

  // Высота выноски зависит от текста: место считается по уже отрисованной.
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    setPlace(
      calloutPlace(
        rect,
        { width: window.innerWidth, height: window.innerHeight },
        { width: node.offsetWidth, height: node.offsetHeight },
      ),
    );
  }, [rect, item]);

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
  onShow?: (show: TourShow) => void;
  onHide?: () => void;
  onDone: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<Box | null>(null);
  // Сначала выноска показывает на кружок, по касанию кружок открывает своё окно.
  const [opened, setOpened] = useState(false);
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
  }, [index, items, finish]);

  if (!rect || index >= items.length) return null;
  const item = items[index];
  const pad = 6;
  const next = () => {
    if (item.show && !opened) {
      // Выноска уходит, кружок открывает своё окно; следующее касание ведёт дальше.
      setOpened(true);
      handlers.current.onShow?.(item.show);
      return;
    }
    if (opened) handlers.current.onHide?.();
    // Окно закрывается, следующий кружок подсвечивается после его ухода.
    window.setTimeout(
      () => {
        setOpened(false);
        setIndex((i) => i + 1);
      },
      opened ? 260 : 0,
    );
  };

  return (
    <div
      className={`map-tour${opened ? ' is-showing' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={`Знакомство с картой: ${item.name}`}
      data-step={index}
      onClick={next}
    >
      {opened ? null : (
        <>
          <div
            className="map-tour-ring"
            style={{ top: rect.top - pad, left: rect.left - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }}
            aria-hidden="true"
          />
          <TourCard key={index} item={item} step={index + 1} total={items.length} rect={rect} />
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
