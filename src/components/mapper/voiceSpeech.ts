/**
 * ПРОБА (7.12): голос браузера для пошагового режима «Нового объекта».
 *
 * Говорит и слушает сам телефон: синтез речи и распознавание встроены в
 * браузер, сервер помощника не нужен. Где распознавания нет (встроенный
 * браузер Telegram, Firefox), режим остаётся: человек отвечает нажатием.
 */

export interface HeardAnswer {
  /** Что услышано; null — тишина или сбой. */
  text: string | null;
  /** Микрофон запрещён или недоступен: дальше слушаем только по нажатию. */
  denied: boolean;
}

export interface VoiceIO {
  readonly canSpeak: boolean;
  readonly canHear: boolean;
  /** Сказать фразу; завершается, когда фраза прозвучала или прервана. */
  speak(text: string): Promise<void>;
  /** Слушать один ответ. `onInterim` получает слова по мере распознавания. */
  listen(onInterim?: (text: string) => void): Promise<HeardAnswer>;
  /** Замолчать и перестать слушать. */
  stop(): void;
  /**
   * Вызывается прямо из нажатия: iPhone разрешает голос только после жеста.
   */
  prime(): void;
}

interface RecognitionResult {
  isFinal?: boolean;
  0?: { transcript: string };
}

interface RecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: { results: ArrayLike<RecognitionResult> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  start(): void;
  stop(): void;
  abort?: () => void;
}

function recognitionClass(): (new () => RecognitionLike) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => RecognitionLike;
    webkitSpeechRecognition?: new () => RecognitionLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function synth(): SpeechSynthesis | null {
  if (typeof window === 'undefined') return null;
  if (typeof window.speechSynthesis === 'undefined' || typeof SpeechSynthesisUtterance === 'undefined') return null;
  return window.speechSynthesis;
}

/** Сколько ждать ответа, прежде чем перестать слушать. */
const LISTEN_MS = 9000;

export function browserVoice(): VoiceIO {
  let recognition: RecognitionLike | null = null;
  // Номер текущей фразы: прерванная фраза не должна завершить новую.
  let speakSeq = 0;
  let endSpeak: (() => void) | null = null;
  let endListen: ((answer: HeardAnswer) => void) | null = null;

  const stopSpeaking = () => {
    speakSeq += 1;
    synth()?.cancel();
    endSpeak?.();
    endSpeak = null;
  };

  const stopListening = () => {
    const done = endListen;
    endListen = null;
    try {
      recognition?.abort?.();
    } catch {
      // Уже остановлено.
    }
    recognition = null;
    done?.({ text: null, denied: false });
  };

  return {
    canSpeak: synth() != null,
    canHear: recognitionClass() != null,

    prime() {
      const engine = synth();
      if (!engine) return;
      try {
        const silent = new SpeechSynthesisUtterance(' ');
        silent.volume = 0;
        silent.lang = 'ru-RU';
        engine.speak(silent);
      } catch {
        // Голоса нет: режим останется текстовым.
      }
    },

    speak(text: string) {
      stopSpeaking();
      const engine = synth();
      const clean = text.trim();
      if (!engine || !clean) return Promise.resolve();
      const seq = ++speakSeq;
      return new Promise<void>((resolve) => {
        let finished = false;
        const finish = () => {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          if (seq === speakSeq) endSpeak = null;
          resolve();
        };
        endSpeak = finish;
        const utterance = new SpeechSynthesisUtterance(clean);
        utterance.lang = 'ru-RU';
        utterance.rate = 1.05;
        const russian = engine.getVoices().find((voice) => voice.lang?.toLowerCase().startsWith('ru'));
        if (russian) utterance.voice = russian;
        utterance.onend = finish;
        utterance.onerror = finish;
        // На iPhone конец фразы иногда не приходит: не ждём его вечно.
        const timer = setTimeout(finish, 2500 + clean.length * 95);
        try {
          engine.speak(utterance);
        } catch {
          finish();
        }
      });
    },

    listen(onInterim) {
      stopListening();
      const Recognition = recognitionClass();
      if (!Recognition) return Promise.resolve({ text: null, denied: true });
      return new Promise<HeardAnswer>((resolve) => {
        let latest = '';
        let settled = false;
        const settle = (answer: HeardAnswer) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (endListen === settle) endListen = null;
          recognition = null;
          resolve(answer);
        };
        endListen = settle;
        const current = new Recognition();
        recognition = current;
        current.lang = 'ru-RU';
        current.interimResults = true;
        current.continuous = false;
        current.onresult = (event) => {
          const parts: string[] = [];
          let final = false;
          for (let i = 0; i < event.results.length; i += 1) {
            const result = event.results[i];
            const piece = result?.[0]?.transcript ?? '';
            if (piece) parts.push(piece);
            if (result?.isFinal) final = true;
          }
          latest = parts.join(' ').trim();
          if (latest) onInterim?.(latest);
          if (final && latest) {
            try {
              current.stop();
            } catch {
              // Уже остановлено.
            }
            settle({ text: latest, denied: false });
          }
        };
        // Safari на iPhone не всегда помечает ответ окончательным: берём последнее услышанное.
        current.onend = () => settle({ text: latest || null, denied: false });
        current.onerror = (event) => {
          const denied = event?.error === 'not-allowed' || event?.error === 'service-not-allowed';
          settle({ text: latest || null, denied });
        };
        const timer = setTimeout(() => {
          try {
            current.stop();
          } catch {
            // Уже остановлено.
          }
          settle({ text: latest || null, denied: false });
        }, LISTEN_MS);
        try {
          current.start();
        } catch {
          settle({ text: null, denied: true });
        }
      });
    },

    stop() {
      stopSpeaking();
      stopListening();
    },
  };
}
