import { AudioLines, Mic, Send, Square, Video } from 'lucide-react';
import { useEffect, useImperativeHandle, useRef, useState, type FormEvent, type Ref } from 'react';
import {
  askAssistantV1,
  assistantErrorText,
  type AssistantV1Proposal,
  type ChatTurn,
} from '../../services/assistantApi';
import { BrandMark } from '../BrandMark';

/**
 * Помощник внутри пути картографа: строка внизу экрана «Новый объект».
 *
 * Отдельного пути у помощника нет (слово Алхаса 25.11: «Никаких 2, 3, 10
 * путей картографа быть не может»). Он сопровождает человека на том же экране:
 * сам говорит, что увидел на снимке, отвечает текстом и голосом и правит поля
 * анкеты с его слов. Ходит через шов v1 (`docs/assistant-seam-v1.md`).
 * Разговор с камерой для координатора открывается этой же строкой.
 */
export interface CompanionHandle {
  /** Помощник говорит сам, без вопроса: что он увидел на снимке. */
  say(text: string): void;
}

interface CompanionProps {
  ref?: Ref<CompanionHandle>;
  /** Что сейчас в анкете: помощник видит это и не спрашивает заново. */
  form: Record<string, string | number>;
  /** Поля, которые помощник предложил со слов человека, и замечания вне полей. */
  onAnswer: (proposals: AssistantV1Proposal[], notes: string[]) => void;
  /** Помощник смотрит снимок. */
  looking?: boolean;
  /** Что можно сказать сейчас: подсказка в поле ввода. */
  placeholder: string;
  /** Координатору, администратору и владельцу доступен разговор с камерой. */
  canLive?: boolean;
  onLive?: () => void;
  /** ПРОБА 7.12: помощник ведёт по вопросам голосом; кнопка стоит над строкой. */
  onGuide?: () => void;
  /** Пока голос ведёт по шагам, строка скрыта, а разговор в ней сохраняется. */
  hidden?: boolean;
  // Шов для тестов.
  ask?: typeof askAssistantV1;
}

const MAX_TURNS = 8;

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start(): void;
  stop(): void;
}

function speechRecognition(): (new () => SpeechRecognitionLike) | null {
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function speak(text: string) {
  if (typeof window.speechSynthesis === 'undefined' || typeof SpeechSynthesisUtterance === 'undefined') return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'ru-RU';
  window.speechSynthesis.speak(utterance);
}

export function Companion({
  ref,
  form,
  onAnswer,
  looking = false,
  placeholder,
  canLive = false,
  onLive,
  onGuide,
  hidden = false,
  ask = askAssistantV1,
}: CompanionProps) {
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [reply, setReply] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hearing, setHearing] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const canHear = speechRecognition() != null;

  // Экран закрылся: микрофон и речь останавливаются.
  useEffect(
    () => () => {
      recognitionRef.current?.stop();
      if (typeof window.speechSynthesis !== 'undefined') window.speechSynthesis.cancel();
    },
    [],
  );

  useImperativeHandle(
    ref,
    () => ({
      say(words: string) {
        const clean = words.trim();
        if (!clean) return;
        setError(null);
        setReply(clean);
        // Сказанное о снимке остаётся в разговоре: дальше помощник помнит свои слова.
        setTurns((current) => [...current, { role: 'assistant' as const, text: clean }].slice(-MAX_TURNS));
      },
    }),
    [],
  );

  const send = async (said: string, spoken: boolean) => {
    const clean = said.trim();
    if (!clean || busy) return;
    const history = turns;
    setTurns((current) => [...current, { role: 'user' as const, text: clean }].slice(-MAX_TURNS));
    setText('');
    setError(null);
    setBusy(true);
    try {
      const answer = await ask({ app: 'map', event: 'message', message: clean, form, history });
      if (answer.proposals.length > 0 || answer.notes.length > 0) onAnswer(answer.proposals, answer.notes);
      const words = answer.say || 'Записал.';
      setReply(words);
      setTurns((current) => [...current, { role: 'assistant' as const, text: words }].slice(-MAX_TURNS));
      if (spoken) speak(words);
    } catch (failure) {
      setError(assistantErrorText(failure));
    } finally {
      setBusy(false);
    }
  };

  const hear = () => {
    const Recognition = speechRecognition();
    if (!Recognition || busy) return;
    if (hearing) {
      recognitionRef.current?.stop();
      return;
    }
    const recognition = new Recognition();
    recognition.lang = 'ru-RU';
    recognition.interimResults = false;
    recognition.onresult = (event) => {
      const said = event.results[0]?.[0]?.transcript ?? '';
      if (said.trim()) void send(said, true);
    };
    recognition.onend = () => setHearing(false);
    recognition.onerror = () => setHearing(false);
    recognitionRef.current = recognition;
    setHearing(true);
    try {
      recognition.start();
    } catch {
      setHearing(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void send(text, false);
  };

  const typed = text.trim().length > 0;
  const working = busy ? 'Думаю…' : looking ? 'Смотрю снимок…' : null;

  return (
    <div className="nf-companion" hidden={hidden}>
      {onGuide && (
        <button type="button" className="nf-guide-start" onClick={onGuide}>
          <AudioLines size={18} aria-hidden="true" />
          Заполнить голосом по шагам
        </button>
      )}
      {(working || reply) && !error && (
        <p className={`nf-companion-say${working ? ' is-busy' : ''}`} role="status">
          <BrandMark size={16} />
          <span>{working ?? reply}</span>
        </p>
      )}
      {error && (
        <p className="nf-companion-say is-error" role="alert">
          {error}
        </p>
      )}
      <form className="nf-companion-bar" onSubmit={submit}>
        <input
          className="nf-companion-input"
          aria-label="Помощник"
          placeholder={hearing ? 'Слушаю…' : placeholder}
          value={text}
          maxLength={500}
          enterKeyHint="send"
          onChange={(event) => setText(event.target.value)}
        />
        {typed ? (
          <button type="submit" className="is-send" aria-label="Отправить" disabled={busy}>
            <Send size={18} aria-hidden="true" />
          </button>
        ) : (
          canHear && (
            <button
              type="button"
              className={hearing ? 'is-on' : ''}
              aria-label={hearing ? 'Остановить запись' : 'Сказать голосом'}
              aria-pressed={hearing}
              disabled={busy}
              onClick={hear}
            >
              {hearing ? <Square size={16} aria-hidden="true" /> : <Mic size={18} aria-hidden="true" />}
            </button>
          )
        )}
        {canLive && onLive && (
          <button type="button" className="is-live" aria-label="Камера и голос" onClick={onLive}>
            <Video size={18} aria-hidden="true" />
          </button>
        )}
      </form>
    </div>
  );
}
