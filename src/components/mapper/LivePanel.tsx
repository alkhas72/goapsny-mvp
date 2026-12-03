import { Camera, Check, Square } from 'lucide-react';
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { assistantErrorText, fetchLiveToken } from '../../services/assistantApi';
import {
  captureVideoFrame,
  measureText,
  primeLiveAudio,
  startLive,
  type LiveMeasure,
  type LiveSession,
  type LiveState,
} from '../../services/geminiLive';

/**
 * Разговор координатора с помощником через камеру и голос (Gemini Live),
 * внутри тех же шагов «Новый объект». Цифры, которые помощник записал в
 * разговоре, сразу уходят в поля карточки.
 */
export type LiveStepId = 'place' | 'entrance' | 'inside' | 'toilet';

export interface LiveProgress {
  place: boolean;
  entrance: boolean;
  inside: boolean;
  toilet: boolean;
}

interface LivePanelProps {
  onMeasure: (measure: LiveMeasure) => void;
  onFrame?: (file: File) => void;
  photoCount?: number;
  maxPhotos?: number;
  progress?: LiveProgress;
  onJumpStep?: (step: LiveStepId) => void;
  // Швы для тестов.
  liveToken?: typeof fetchLiveToken;
  liveStart?: typeof startLive;
}

export interface LivePanelHandle {
  /** Начать разговор. Вызывать из обработчика нажатия: так браузер даёт звук. */
  begin(): void;
}

const STATE_TEXT: Record<Exclude<LiveState, 'ended'>, string> = {
  connecting: 'Соединяю…',
  listening: 'Слушаю и смотрю',
};

export const LivePanel = forwardRef<LivePanelHandle, LivePanelProps>(function LivePanel(
  { onMeasure, onFrame, photoCount = 0, maxPhotos = 5, progress, onJumpStep, liveToken = fetchLiveToken, liveStart = startLive },
  ref,
) {
  const [state, setState] = useState<LiveState | null>(null);
  const [lines, setLines] = useState<{ who: 'you' | 'assistant'; text: string }[]>([]);
  const [noted, setNoted] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const capturingRef = useRef(false);
  const autoShotDoneRef = useRef(false);
  const photoCountRef = useRef(photoCount);
  photoCountRef.current = photoCount;
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const sessionRef = useRef<LiveSession | null>(null);
  const logRef = useRef<HTMLDivElement | null>(null);
  // Закрыли, пока шло соединение: сессию, которая откроется позже, надо сразу остановить.
  const wantedRef = useRef(false);
  const primedRef = useRef<AudioContext | null>(null);

  const on = state === 'connecting' || state === 'listening';
  const shown = on || error != null;

  useEffect(
    () => () => {
      wantedRef.current = false;
      sessionRef.current?.stop();
    },
    [],
  );

  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [lines]);

  const end = () => {
    wantedRef.current = false;
    void primedRef.current?.close().catch(() => undefined);
    primedRef.current = null;
    sessionRef.current?.stop();
    sessionRef.current = null;
    setState(null);
    setError(null);
  };

  const begin = async () => {
    if (on || !videoRef.current) return;
    // Звук готовим прямо в нажатии: после ожидания токена браузер его уже не даст.
    const audio = primeLiveAudio();
    primedRef.current = audio;
    wantedRef.current = true;
    setError(null);
    setLines([]);
    setNoted(null);
    capturingRef.current = false;
    autoShotDoneRef.current = false;
    setState('connecting');
    try {
      const { token, model } = await liveToken();
      const session = await liveStart(
        token,
        model,
        videoRef.current,
        {
          onState: (next) => setState(next === 'ended' ? null : next),
          onText: (who, said) =>
            setLines((current) => {
              const last = current[current.length - 1];
              // Расшифровка приходит кусками: дописываем реплику того же говорящего.
              if (last && last.who === who) return [...current.slice(0, -1), { who, text: last.text + said }];
              return [...current, { who, text: said }].slice(-8);
            }),
          onMeasure: (measure) => {
            onMeasure(measure);
            const words = measureText(measure);
            if (words) setNoted(words);
            const hasEntranceFact =
              measure.steps != null || measure.stepHeightCm != null || measure.doorWidthCm != null || Boolean(measure.ramp);
            if (
              onFrame &&
              hasEntranceFact &&
              !autoShotDoneRef.current &&
              !capturingRef.current &&
              photoCountRef.current < maxPhotos &&
              videoRef.current
            ) {
              capturingRef.current = true;
              autoShotDoneRef.current = true;
              void captureVideoFrame(videoRef.current)
                .then((file) => {
                  if (file && photoCountRef.current < maxPhotos) onFrame(file);
                  else autoShotDoneRef.current = false;
                })
                .finally(() => {
                  capturingRef.current = false;
                });
            }
          },
          onError: setError,
        },
        audio,
      );
      if (!wantedRef.current) {
        session.stop();
        return;
      }
      primedRef.current = null;
      sessionRef.current = session;
    } catch (failure) {
      primedRef.current = null;
      void audio?.close().catch(() => undefined);
      setState(null);
      setError(failure instanceof Error && failure.name === 'Error' ? failure.message : assistantErrorText(failure));
    }
  };

  useImperativeHandle(ref, () => ({ begin: () => void begin() }));

  const lastLine = lines.length > 0 ? lines[lines.length - 1] : null;

  // Видео стоит в разметке всегда: при запуске занимает верхнюю половину экрана,
  // а под ним остаётся живая прокручиваемая карточка объекта.
  return (
    <div className={`nf-live${shown ? ' is-on' : ''}`} role="region" aria-label="Камера и голос" aria-hidden={!shown}>
      <video ref={videoRef} className="nf-live-video" muted playsInline aria-label="Камера" />
      {shown && (
        <div className="nf-live-overlay">
          <div className="nf-live-top">
            {on && (
              <p className="nf-live-state" role="status">
                {STATE_TEXT[state === 'listening' ? 'listening' : 'connecting']}
              </p>
            )}
            {noted && <p className="nf-live-noted">{noted}</p>}
          </div>
          <div className="nf-live-panel">
            {error && (
              <p className="nf-live-error" role="alert">
                {error}
              </p>
            )}
            {lastLine && (
              <p ref={logRef} className={`nf-live-caption${lastLine.who === 'you' ? ' is-you' : ''}`}>
                {lastLine.text}
              </p>
            )}
            <div className="nf-live-actions">
              {on && onFrame && (
                <button
                  type="button"
                  className="nf-live-btn"
                  disabled={photoCount >= maxPhotos}
                  onClick={() => {
                    if (!videoRef.current || capturingRef.current || photoCountRef.current >= maxPhotos) return;
                    capturingRef.current = true;
                    void captureVideoFrame(videoRef.current)
                      .then((file) => {
                        if (file && photoCountRef.current < maxPhotos) onFrame(file);
                      })
                      .finally(() => {
                        capturingRef.current = false;
                      });
                  }}
                >
                  <Camera size={16} aria-hidden="true" />{' '}
                  {photoCount >= maxPhotos ? `Кадров ${maxPhotos}/${maxPhotos}` : photoCount > 0 ? `Кадр (${photoCount}/${maxPhotos})` : 'Кадр'}
                </button>
              )}
              <button type="button" className="nf-live-btn is-stop" onClick={end}>
                <Square size={15} aria-hidden="true" /> {on ? 'Закончить' : 'Закрыть'}
              </button>
            </div>
          </div>
        </div>
      )}
      {shown && progress && (
        <div className="nf-live-steps" aria-label="Ход заполнения">
          {(
            [
              ['place', 'Место'],
              ['entrance', 'Вход'],
              ['inside', 'В здании'],
              ['toilet', 'Туалет'],
            ] as const
          ).map(([id, label]) => {
            const done = progress[id];
            const firstPending =
              !progress.place ? 'place' : !progress.entrance ? 'entrance' : !progress.inside ? 'inside' : !progress.toilet ? 'toilet' : null;
            const active = !done && firstPending === id;
            return (
              <button
                key={id}
                type="button"
                className={`nf-live-step${done ? ' is-done' : ''}${active ? ' is-active' : ''}`}
                onClick={() => onJumpStep?.(id)}
              >
                {done && <Check size={12} aria-hidden="true" />}
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
});
