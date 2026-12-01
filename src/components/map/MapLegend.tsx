import { useEffect, useRef, useState } from 'react';
import type { PlaceFilters } from '../../services/places';
import { STATUS_META } from '../../shared/index';
import { RAMP_COLOR } from '../../utils/status';

type LegendKey = 'green' | 'yellow' | 'red' | 'ramp';

const ROWS: { key: LegendKey; label: string; color: string }[] = [
  { key: 'green', label: STATUS_META.green.ru, color: STATUS_META.green.color },
  { key: 'yellow', label: STATUS_META.yellow.ru, color: STATUS_META.yellow.color },
  { key: 'red', label: STATUS_META.red.ru, color: STATUS_META.red.color },
  { key: 'ramp', label: 'Приставной пандус', color: RAMP_COLOR },
];

interface MapLegendProps {
  filters: PlaceFilters;
  onChange: (filters: PlaceFilters) => void;
}

function isOn(filters: PlaceFilters, key: LegendKey): boolean {
  return key === 'ramp' ? filters.portableRamp === true : filters.status === key;
}

/**
 * Светофор слева, всегда на экране (Алхас, 1.12): три цвета доступности и
 * пурпурная точка приставного пандуса. Нажатие раскрывает подписи; строка
 * оставляет на карте только такие места, повторное нажатие возвращает все.
 */
export function MapLegend({ filters, onChange }: MapLegendProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);

  const toggle = (key: LegendKey) => {
    if (!open) {
      setOpen(true);
      return;
    }
    const on = isOn(filters, key);
    if (key === 'ramp') onChange({ ...filters, portableRamp: !on });
    else onChange({ ...filters, status: on ? 'all' : key });
  };

  const renderRow = (row: (typeof ROWS)[number]) => {
    const on = isOn(filters, row.key);
    return (
      <button
        key={row.key}
        type="button"
        className={`map-legend-row${on ? ' is-on' : ''}`}
        aria-pressed={on}
        aria-label={row.label}
        data-touch-target="44"
        onClick={() => toggle(row.key)}
      >
        <span className="map-legend-dot" style={{ backgroundColor: row.color }} aria-hidden="true" />
        {open && <span className="map-legend-label">{row.label}</span>}
      </button>
    );
  };

  // Светофор: три огня в тёмном корпусе; выбранный горит, остальные гаснут.
  // Пурпурная точка пандуса стоит отдельным кружком под ним.
  const statusChosen = filters.status === 'green' || filters.status === 'yellow' || filters.status === 'red';
  return (
    <div ref={ref} className={`map-legend${open ? ' is-open' : ''}`} role="group" aria-label="Легенда карты">
      <div className={`map-legend-light${statusChosen ? ' has-choice' : ''}`}>
        {ROWS.slice(0, 3).map(renderRow)}
      </div>
      <div className="map-legend-ramp">{renderRow(ROWS[3])}</div>
    </div>
  );
}
