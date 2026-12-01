import { Camera, ChevronLeft, ChevronRight, Trash2, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";

export interface ShotPhoto {
  file: File;
  url: string;
}

/** Как фото называется для человека с экранным диктором: первое всегда вход. */
function photoName(index: number): string {
  return index === 0 ? "Фото входа" : `Фото ${index + 1}`;
}

/**
 * Ряд ячеек под снимком (слово Алхаса 30.11): человек видит, сколько фото
 * помещается, без пояснений. Снятое фото встаёт миниатюрой в свою ячейку,
 * следующая пустая ячейка снимает ещё одно, остальные просто пустые.
 */
export function PhotoCells({
  photos,
  max,
  onAdd,
  onOpen,
}: {
  photos: ShotPhoto[];
  max: number;
  onAdd: () => void;
  onOpen: (index: number) => void;
}) {
  return (
    <div className="nf-cells" role="group" aria-label="Фото">
      {Array.from({ length: max }, (_, i) => {
        const photo = photos[i];
        if (photo) {
          return (
            <button
              key={photo.url}
              type="button"
              className="nf-cell is-filled"
              aria-label={`${photoName(i)}, открыть`}
              onClick={() => onOpen(i)}
            >
              <img src={photo.url} alt="" />
            </button>
          );
        }
        if (i === photos.length) {
          return (
            <button
              key={`next-${i}`}
              type="button"
              className="nf-cell is-next"
              aria-label="Добавить фото"
              onClick={onAdd}
            >
              <Camera size={20} aria-hidden="true" />
            </button>
          );
        }
        return (
          <span key={`empty-${i}`} className="nf-cell" aria-hidden="true" />
        );
      })}
    </div>
  );
}

/**
 * Просмотр снятого на весь экран: фото целиком, листание пальцем или
 * стрелками, лишнее убирается здесь же.
 */
export function PhotoViewer({
  photos,
  index,
  onIndex,
  onRemove,
  onClose,
}: {
  /** Снятые фото или уже сохранённые (карточка места, очередь проверки): нужен только адрес. */
  photos: { url: string }[];
  index: number;
  onIndex: (index: number) => void;
  /** Без него кнопки «Убрать фото» нет: чужие и сохранённые фото только смотрят. */
  onRemove?: (index: number) => void;
  onClose: () => void;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  // Номер сменился от листания пальцем: лента уже там, двигать её не нужно.
  const swiped = useRef(false);
  // Лента едет сама (стрелка, открытие): её прокрутку за листание не считаем.
  const moving = useRef<number | null>(null);
  const opened = useRef(false);

  // Лента встаёт на нужное фото: сразу при открытии, плавно по стрелкам.
  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    if (swiped.current) {
      swiped.current = false;
      return;
    }
    const left = index * track.clientWidth;
    if (Math.abs(track.scrollLeft - left) >= 2) moving.current = index;
    track.scrollTo?.({ left, behavior: opened.current ? "smooth" : "auto" });
    opened.current = true;
  }, [index, photos.length]);

  useEffect(() => {
    // Фокус уходит в просмотр и возвращается туда, откуда его открыли.
    const opener = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => opener?.focus?.();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      } else if (event.key === "ArrowLeft" && index > 0) onIndex(index - 1);
      else if (event.key === "ArrowRight" && index < photos.length - 1)
        onIndex(index + 1);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [index, photos.length, onClose, onIndex]);

  return (
    <div
      className="nf-viewer"
      role="dialog"
      aria-modal="true"
      aria-label="Просмотр фото"
    >
      <header className="nf-viewer-top">
        <span aria-live="polite">
          {index + 1} из {photos.length}
        </span>
        <button
          ref={closeRef}
          type="button"
          aria-label="Закрыть просмотр"
          onClick={onClose}
        >
          <X size={22} aria-hidden="true" />
        </button>
      </header>
      <div
        ref={trackRef}
        className="nf-viewer-track"
        onPointerDown={() => {
          // Человек взял ленту пальцем: дальше ведёт он.
          moving.current = null;
        }}
        onScroll={(event) => {
          const track = event.currentTarget;
          if (track.clientWidth === 0) return;
          if (moving.current != null) {
            if (
              Math.abs(track.scrollLeft - moving.current * track.clientWidth) <
              2
            )
              moving.current = null;
            return;
          }
          const at = Math.min(
            photos.length - 1,
            Math.max(0, Math.round(track.scrollLeft / track.clientWidth)),
          );
          if (at === index) return;
          swiped.current = true;
          onIndex(at);
        }}
      >
        {photos.map((photo, i) => (
          <div
            key={photo.url}
            className="nf-viewer-slide"
            aria-hidden={i !== index}
          >
            <img src={photo.url} alt={photoName(i)} />
          </div>
        ))}
      </div>
      {(onRemove || photos.length > 1) && (
        <footer className="nf-viewer-foot">
          <button
            type="button"
            className="nf-viewer-step"
            aria-label="Предыдущее фото"
            disabled={index === 0}
            onClick={() => onIndex(index - 1)}
          >
            <ChevronLeft size={22} aria-hidden="true" />
          </button>
          {onRemove ? (
            <button
              type="button"
              className="nf-btn is-ghost"
              onClick={() => onRemove(index)}
            >
              <Trash2 size={18} aria-hidden="true" /> Убрать фото
            </button>
          ) : (
            <span style={{ flex: 1 }} aria-hidden="true" />
          )}
          <button
            type="button"
            className="nf-viewer-step"
            aria-label="Следующее фото"
            disabled={index >= photos.length - 1}
            onClick={() => onIndex(index + 1)}
          >
            <ChevronRight size={22} aria-hidden="true" />
          </button>
        </footer>
      )}
    </div>
  );
}
