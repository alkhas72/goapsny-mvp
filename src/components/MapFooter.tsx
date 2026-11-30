import { CircleUserRound } from 'lucide-react';

interface MapFooterProps {
  onCabinet: () => void;
  /** Сколько своих объектов человека на проверке. */
  review?: number;
  /** Сколько объектов лежат на устройстве и ждут отправки. */
  waiting?: number;
}

function cabinetLabel(review: number, waiting: number): string {
  const parts = ['Кабинет'];
  if (review > 0) parts.push(`на проверке: ${review}`);
  if (waiting > 0) parts.push(`ждут отправки: ${waiting}`);
  return parts.join(', ');
}

/**
 * Низ экрана карты. Решение Арбитра 25.11: Instagram, Telegram и «Сайт» живут
 * в меню, на карте остаётся один вход в кабинет круглой кнопкой.
 *
 * Число на кнопке (слово Алхаса 30.11): сколько объектов человека лежит в
 * кабинете и ещё не на карте. Это объекты на проверке и те, что ждут отправки.
 */
export function MapFooter({ onCabinet, review = 0, waiting = 0 }: MapFooterProps) {
  const total = review + waiting;
  return (
    <footer className="public-bottom-rail">
      <button
        type="button"
        className="footer-cabinet-btn"
        aria-label={cabinetLabel(review, waiting)}
        title="Кабинет"
        onClick={onCabinet}
      >
        <CircleUserRound size={24} aria-hidden="true" />
        <span className="footer-cabinet-text">Кабинет</span>
        {total > 0 && (
          <span className="footer-badge" aria-hidden="true">
            {total > 99 ? '99+' : total}
          </span>
        )}
      </button>
    </footer>
  );
}
