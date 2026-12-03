/**
 * Разговор координатора с Gemini Live: голос и камера, прямо из браузера.
 *
 * Сервер (`api/live-token.js`) выдаёт одноразовый короткий токен; с ним
 * браузер открывает WebSocket к Google и шлёт звук микрофона (PCM 16 кГц) и
 * кадры камеры (JPEG, не чаще одного в секунду). Ответ приходит звуком
 * (PCM 24 кГц) и текстом расшифровки.
 *
 * Формат сообщений сверен с документацией Gemini Live API 25.11.2026.
 * С настоящим ключом разговор ещё не запускался: что в документации не
 * нашлось (сообщение о готовности сервера), обрабатывается с запасом, а
 * причина обрыва выводится на экран дословно.
 */

export const LIVE_WS_URL =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';

export const MIC_RATE = 16000;
export const SPEAKER_RATE = 24000;
/** Кадр камеры не чаще одного в секунду (предел сервиса). */
const FRAME_INTERVAL_MS = 2000;
const FRAME_MAX_SIDE = 480;
const MAX_WS_BUFFERED = 256 * 1024;
const MEDIA_TIMEOUT_MS = 30_000;
/** Если сервер не прислал ничего после настройки, начинаем сами. */
const READY_FALLBACK_MS = 3000;

export const LIVE_INSTRUCTION = [
  'Ты ведущий помощник координатора карты доступности GoApsny (Абхазия). Говоришь по-русски, очень коротко (1–2 фразы), и строго ведёшь человека по шагам сверху вниз. Всегда задавай только ОДИН вопрос за раз, не вываливай список вопросов.',
  'Твой сценарий из 5 шагов:',
  'Шаг 1 (Локация): спроси, что это за место (название и категория: аптека, кафе, магазин и т. д.). По видео название и категорию не угадывай. Как только человек назвал — сразу вызови save_measure(name, category) и перейди к шагу 2.',
  'Шаг 2 (Вход): посмотри на вход в камере, коротко назови что видишь (сколько ступеней, примерная высота в см, есть ли пандус, ширина двери; порог низкой ступени 5 см, дверь от 80 см) и спроси «верно?». Если плохо видно — мягко попроси показать ближе. Как только человек подтвердил или поправил — сразу вызови save_measure(steps, step_height_cm, ramp, door_width_cm, note) и перейди к шагу 3.',
  'Шаг 3 (В здании): одним вопросом спроси про проходы внутри (есть ли ступеньки, широкие ли двери, лифт или парковка рядом). После ответа сразу вызови save_measure(inside_steps, inside_doors_wide, elevator, accessible_parking) и перейди к шагу 4.',
  'Шаг 4 (Туалет): спроси, есть ли туалет для посетителей и доступен ли он на коляске (дверь, поручни, раковина). После ответа сразу вызови save_measure(toilet, toilet_accessible, toilet_grab_bars, toilet_door_wide, hand_wash, toilet_note) и перейди к шагу 5.',
  'Шаг 5 (Финал): коротко скажи «Всё записал в карточку, можно закрывать камеру и жать Отправить».',
  'КРИТИЧНО: вызывай save_measure НЕМЕДЛЕННО, как только услышал или увидел даже ОДИН факт (название, категорию, ступени, дверь, пандус, лифт, туалет) — не жди конца разговора и не копи ответы в памяти, чтобы человек прямо на экране видел пошаговую фиксацию. На «дальше» или «не знаю» сразу переходи к следующему шагу.',
].join(' ');

export type LiveRamp = 'none' | 'permanent' | 'portable_available' | 'portable_on_request' | 'lift';
export type LiveYesNo = 'yes' | 'no';
export type LiveToiletAcc = 'yes' | 'partial' | 'no';

/** Что помощник записал в разговоре: факты входа и здания. */
export interface LiveMeasure {
  name?: string | null;
  category?: string | null;
  steps: number | null;
  stepHeightCm: number | null;
  doorWidthCm: number | null;
  ramp?: LiveRamp | null;
  elevator?: LiveYesNo | null;
  accessibleParking?: LiveYesNo | null;
  insideSteps?: LiveYesNo | null;
  insideDoorsWide?: LiveYesNo | null;
  toilet?: LiveYesNo | null;
  toiletAccessible?: LiveToiletAcc | null;
  toiletGrabBars?: LiveYesNo | null;
  toiletDoorWide?: LiveYesNo | null;
  handWash?: LiveYesNo | null;
  toiletNote?: string | null;
  note: string | null;
}

const RAMP_WORDS: Record<LiveRamp, string> = {
  none: 'без пандуса',
  permanent: 'стационарный пандус',
  lift: 'подъёмник',
  portable_available: 'приставной пандус',
  portable_on_request: 'пандус по запросу',
};

/** Те же факты словами, как их видит человек. */
export function measureText(m: LiveMeasure): string {
  const parts: string[] = [];
  if (m.name) parts.push(m.name);
  if (m.steps != null) parts.push(`ступеней ${m.steps}`);
  if (m.stepHeightCm != null) parts.push(`ступень ${m.stepHeightCm} см`);
  if (m.doorWidthCm != null) parts.push(`дверь ${m.doorWidthCm} см`);
  if (m.ramp) parts.push(RAMP_WORDS[m.ramp]);
  if (m.elevator === 'yes') parts.push('лифт');
  if (m.toilet === 'yes') parts.push('туалет');
  return parts.join(' · ');
}

const MEASURE_TOOL = {
  functionDeclarations: [
    {
      name: 'save_measure',
      description: 'Записать факты входа и здания в карточку объекта, когда они названы и координатор согласен.',
      parameters: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING', description: 'Название места — ТОЛЬКО если человек сам назвал его голосом.' },
          category: {
            type: 'STRING',
            description: 'Категория — ТОЛЬКО если человек назвал её голосом: health, food, shops, government, bank_post, education, leisure, tourism, accommodation, public_transport, sport.',
          },
          steps: { type: 'INTEGER', description: 'Сколько ступеней ведёт к двери; 0, если ступеней нет.' },
          step_height_cm: { type: 'INTEGER', description: 'Высота самой высокой ступени, сантиметры.' },
          door_width_cm: { type: 'INTEGER', description: 'Ширина дверного проёма, сантиметры.' },
          ramp: {
            type: 'STRING',
            description: 'Пандус: none (нет), permanent (стационарный), portable_available (приставной в наличии), portable_on_request (приставной по запросу), lift (подъёмник).',
          },
          elevator: { type: 'STRING', description: 'Лифт: yes или no.' },
          accessible_parking: { type: 'STRING', description: 'Доступная парковка рядом: yes или no.' },
          inside_steps: { type: 'STRING', description: 'Ступени или пороги внутри: yes или no.' },
          inside_doors_wide: { type: 'STRING', description: 'Широкие проходы внутри от 80 см: yes или no.' },
          toilet: { type: 'STRING', description: 'Туалет для посетителей: yes или no.' },
          toilet_accessible: { type: 'STRING', description: 'Доступность туалета: yes, partial или no.' },
          toilet_grab_bars: { type: 'STRING', description: 'Поручни в туалете: yes или no.' },
          toilet_door_wide: { type: 'STRING', description: 'Широкая дверь туалета от 80 см: yes или no.' },
          hand_wash: { type: 'STRING', description: 'Удобная раковина: yes или no.' },
          toilet_note: { type: 'STRING', description: 'Короткое замечание о туалете.' },
          note: { type: 'STRING', description: 'Короткое замечание о входе или поручнях.' },
        },
      },
    },
  ],
};

/**
 * Первое сообщение разговора: модель, голосовой ответ, указание, функция,
 * расшифровки. Та же настройка зашита сервером в короткий токен
 * (api/_lib/live.js), и по справочнику Google действует именно она; копии
 * сверяет tests/api/live-setup.test.ts.
 */
export function setupMessage(model: string, instruction: string = LIVE_INSTRUCTION): unknown {
  return {
    setup: {
      model: `models/${model}`,
      generationConfig: { responseModalities: ['AUDIO'] },
      systemInstruction: { parts: [{ text: instruction }] },
      tools: [MEASURE_TOOL],
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      // Без сжатия окна разговор со звуком и видео живёт около двух минут.
      contextWindowCompression: { slidingWindow: {} },
    },
  };
}

function wholeIn(value: unknown, min: number, max: number): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(n)) return null;
  const rounded = Math.round(n);
  return rounded >= min && rounded <= max ? rounded : null;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

const RAMPS: readonly LiveRamp[] = ['none', 'permanent', 'portable_available', 'portable_on_request', 'lift'];
const YES_NO: readonly LiveYesNo[] = ['yes', 'no'];
const TOILET_ACC: readonly LiveToiletAcc[] = ['yes', 'partial', 'no'];
const CATEGORIES = [
  'health', 'food', 'shops', 'government', 'bank_post', 'education',
  'leisure', 'tourism', 'accommodation', 'public_transport', 'sport',
] as const;

/** Аргументы функции от модели → замер; всё вне пределов базы отбрасывается. */
export function measureFromArgs(args: unknown): LiveMeasure {
  const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>;
  const name = typeof a.name === 'string' ? a.name.trim().slice(0, 120) : '';
  const note = typeof a.note === 'string' ? a.note.trim().slice(0, 300) : '';
  const toiletNote = typeof a.toilet_note === 'string' ? a.toilet_note.trim().slice(0, 300) : '';
  return {
    name: name || null,
    category: oneOf(a.category, CATEGORIES),
    steps: wholeIn(a.steps, 0, 60),
    stepHeightCm: wholeIn(a.step_height_cm, 0, 100),
    doorWidthCm: wholeIn(a.door_width_cm, 30, 500),
    ramp: oneOf(a.ramp, RAMPS),
    elevator: oneOf(a.elevator, YES_NO),
    accessibleParking: oneOf(a.accessible_parking, YES_NO),
    insideSteps: oneOf(a.inside_steps, YES_NO),
    insideDoorsWide: oneOf(a.inside_doors_wide, YES_NO),
    toilet: oneOf(a.toilet, YES_NO),
    toiletAccessible: oneOf(a.toilet_accessible, TOILET_ACC),
    toiletGrabBars: oneOf(a.toilet_grab_bars, YES_NO),
    toiletDoorWide: oneOf(a.toilet_door_wide, YES_NO),
    handWash: oneOf(a.hand_wash, YES_NO),
    toiletNote: toiletNote || null,
    note: note || null,
  };
}

/** Снять текущий кадр из живого видеопотока как JPEG File для фотогалереи места. */
export function captureVideoFrame(video: HTMLVideoElement, maxSide = 1280): Promise<File | null> {
  return new Promise((resolve) => {
    if (!video.videoWidth || !video.videoHeight) {
      resolve(null);
      return;
    }
    const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      resolve(null);
      return;
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          resolve(null);
          return;
        }
        resolve(new File([blob], `live-${Date.now()}.jpg`, { type: 'image/jpeg' }));
      },
      'image/jpeg',
      0.85,
    );
  });
}

/** Звук микрофона с частотой устройства → 16 кГц (усреднение соседних отсчётов). */
export function downsample(input: Float32Array, inputRate: number, outputRate: number = MIC_RATE): Float32Array {
  if (inputRate <= outputRate) return input;
  const ratio = inputRate / outputRate;
  const length = Math.floor(input.length / ratio);
  const output = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j += 1) sum += input[j];
    output[i] = end > start ? sum / (end - start) : 0;
  }
  return output;
}

/** Отсчёты −1…1 → 16-битный PCM, младший байт первым. */
export function floatToPcm16(input: Float32Array): Uint8Array {
  const bytes = new Uint8Array(input.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < input.length; i += 1) {
    const s = Math.max(-1, Math.min(1, input[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return bytes;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** Звук ответа (base64, 16-битный PCM) → отсчёты −1…1. */
export function pcm16Base64ToFloat(base64: string): Float32Array {
  const binary = atob(base64);
  const length = Math.floor(binary.length / 2);
  const output = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    const value = binary.charCodeAt(i * 2) | (binary.charCodeAt(i * 2 + 1) << 8);
    output[i] = (value >= 0x8000 ? value - 0x10000 : value) / 0x8000;
  }
  return output;
}

/** Что пришло от сервера, в удобном для экрана виде. */
export interface LiveEvent {
  audio: string[];
  heard: string | null;
  said: string | null;
  interrupted: boolean;
  turnComplete: boolean;
  toolCalls: { id: string; name: string; args: unknown }[];
  /** Сервер предупредил, что скоро закроет разговор. */
  goAway: boolean;
}

export function parseServerMessage(raw: unknown): LiveEvent {
  const m = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const content = (m.serverContent && typeof m.serverContent === 'object' ? m.serverContent : {}) as Record<string, unknown>;
  const turn = (content.modelTurn && typeof content.modelTurn === 'object' ? content.modelTurn : {}) as { parts?: unknown };
  const audio: string[] = [];
  for (const part of Array.isArray(turn.parts) ? turn.parts : []) {
    const data = (part as { inlineData?: { data?: unknown } })?.inlineData?.data;
    if (typeof data === 'string' && data) audio.push(data);
  }
  const text = (value: unknown): string | null => {
    const t = (value as { text?: unknown })?.text;
    return typeof t === 'string' && t ? t : null;
  };
  const calls = (m.toolCall as { functionCalls?: unknown })?.functionCalls;
  const toolCalls = (Array.isArray(calls) ? calls : [])
    .map((c) => c as { id?: unknown; name?: unknown; args?: unknown })
    .filter((c) => typeof c.name === 'string')
    .map((c) => ({ id: typeof c.id === 'string' ? c.id : '', name: c.name as string, args: c.args }));
  return {
    audio,
    heard: text(content.inputTranscription),
    said: text(content.outputTranscription),
    interrupted: content.interrupted === true,
    turnComplete: content.turnComplete === true,
    toolCalls,
    goAway: m.goAway != null,
  };
}

export type LiveState = 'connecting' | 'listening' | 'ended';

export interface LiveHandlers {
  onState(state: LiveState): void;
  /** Строка расшифровки: что услышал помощник или что он сказал. */
  onText(who: 'you' | 'assistant', text: string): void;
  onMeasure(measure: LiveMeasure): void;
  /** Причина обрыва человеческими словами плюс то, что сказал сервер. */
  onError(message: string): void;
}

export interface LiveSession {
  stop(): void;
}

type AudioContextCtor = typeof AudioContext;

function audioCtor(): AudioContextCtor | undefined {
  return window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
}

/**
 * Приготовить звук прямо в обработчике нажатия. Safari на iPhone даёт звук
 * только по действию человека, а токен разговора приходит позже.
 */
export function primeLiveAudio(): AudioContext | null {
  const Ctor = audioCtor();
  if (!Ctor) return null;
  const context = new Ctor();
  void context.resume().catch(() => undefined);
  return context;
}

/**
 * Открыть разговор. Вызывать из обработчика нажатия: браузер даёт микрофон,
 * камеру и звук только по действию человека. `primed` это звук, приготовленный
 * в самом нажатии через primeLiveAudio.
 */
/**
 * Встроенный AudioWorklet: понижает частоту микрофона до 16 кГц и режет на
 * 16-битный PCM порциями ~250 мс в отдельном аудио-потоке, не тормозя UI на iPhone.
 */
const WORKLET_SRC = `
class Pcm16Worklet extends AudioWorkletProcessor {
  constructor(opts) {
    super();
    this.targetRate = (opts && opts.processorOptions && opts.processorOptions.targetRate) || 16000;
    this.ratio = sampleRate / this.targetRate;
    this.chunkSamples = Math.round(this.targetRate * 0.25);
    this.out = new Int16Array(this.chunkSamples);
    this.outIdx = 0;
    this.phase = 0;
    this.acc = 0;
    this.accCount = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      this.acc += ch[i];
      this.accCount += 1;
      this.phase += 1;
      if (this.phase >= this.ratio) {
        this.phase -= this.ratio;
        const avg = this.accCount > 0 ? this.acc / this.accCount : ch[i];
        this.acc = 0;
        this.accCount = 0;
        const s = Math.max(-1, Math.min(1, avg));
        this.out[this.outIdx++] = s < 0 ? s * 0x8000 : s * 0x7fff;
        if (this.outIdx >= this.chunkSamples) {
          const copy = this.out.slice(0);
          this.port.postMessage(copy.buffer, [copy.buffer]);
          this.outIdx = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('goapsny-pcm16', Pcm16Worklet);
`;

async function attachMicCapture(
  audioContext: AudioContext,
  source: MediaStreamAudioSourceNode,
  onPcm: (pcm: Uint8Array) => void,
): Promise<() => void> {
  if (audioContext.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
    const blobUrl = URL.createObjectURL(new Blob([WORKLET_SRC], { type: 'application/javascript' }));
    try {
      await audioContext.audioWorklet.addModule(blobUrl);
      const node = new AudioWorkletNode(audioContext, 'goapsny-pcm16', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        processorOptions: { targetRate: MIC_RATE },
      });
      const silent = audioContext.createGain();
      silent.gain.value = 0;
      node.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
        if (event.data instanceof ArrayBuffer) onPcm(new Uint8Array(event.data));
      };
      source.connect(node);
      node.connect(silent);
      silent.connect(audioContext.destination);
      return () => {
        node.port.onmessage = null;
        try { source.disconnect(node); node.disconnect(); silent.disconnect(); } catch { /* ignore */ }
        URL.revokeObjectURL(blobUrl);
      };
    } catch {
      URL.revokeObjectURL(blobUrl);
    }
  }
  // Запасной путь, если AudioWorklet недоступен: крупный буфер 16384 (~340 мс).
  const processor = audioContext.createScriptProcessor(16384, 1, 1);
  const silent = audioContext.createGain();
  silent.gain.value = 0;
  processor.onaudioprocess = (event) => {
    const pcm = floatToPcm16(downsample(event.inputBuffer.getChannelData(0), audioContext.sampleRate));
    onPcm(pcm);
  };
  source.connect(processor);
  processor.connect(silent);
  silent.connect(audioContext.destination);
  return () => {
    processor.onaudioprocess = null;
    try { source.disconnect(); processor.disconnect(); silent.disconnect(); } catch { /* ignore */ }
  };
}

export async function startLive(
  token: string,
  model: string,
  video: HTMLVideoElement,
  handlers: LiveHandlers,
  primed?: AudioContext | null,
): Promise<LiveSession> {
  const Ctor = audioCtor();
  if ((!Ctor && !primed) || !navigator.mediaDevices?.getUserMedia) {
    void primed?.close().catch(() => undefined);
    throw new Error('Этот браузер не даёт микрофон и камеру.');
  }
  const audioContext = primed ?? new (Ctor as AudioContextCtor)();
  void audioContext.resume().catch(() => undefined);

  // Останавливаем синтез речи браузера, чтобы iOS mediaserverd не конфликтовал с микрофоном.
  if (typeof window !== 'undefined' && typeof window.speechSynthesis !== 'undefined') {
    try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
  }

  let stream: MediaStream;
  try {
    const mediaPromise = navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 15, max: 20 } },
    });
    let timedOut = false;
    stream = await new Promise<MediaStream>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        timedOut = true;
        reject(new Error('timeout'));
      }, MEDIA_TIMEOUT_MS);
      mediaPromise.then(
        (s) => {
          window.clearTimeout(timer);
          if (timedOut) {
            s.getTracks().forEach((t) => t.stop());
            return;
          }
          resolve(s);
        },
        (e) => {
          window.clearTimeout(timer);
          if (!timedOut) reject(e);
        },
      );
    });
  } catch (err) {
    void audioContext.close().catch(() => undefined);
    if (err instanceof Error && err.message === 'timeout') {
      throw new Error('Камера и микрофон не ответили вовремя. Закройте другие вкладки с камерой и попробуйте снова.');
    }
    throw new Error('Нет доступа к микрофону и камере. Разрешите их в настройках браузера.');
  }
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  void video.play().catch(() => undefined);
  // Safari на iPhone может приостановить AudioContext после открытия микрофона.
  if (audioContext.state === 'suspended') void audioContext.resume().catch(() => undefined);

  let stopped = false;
  let ready = false;
  let playAt = 0;
  const playing = new Set<AudioBufferSourceNode>();
  let socket: WebSocket | null = null;
  const send = (message: unknown, droppable = false) => {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    if (droppable && socket.bufferedAmount > MAX_WS_BUFFERED) return;
    socket.send(JSON.stringify(message));
  };

  const source = audioContext.createMediaStreamSource(stream);
  const detachMic = await attachMicCapture(audioContext, source, (pcm) => {
    if (!ready || stopped) return;
    send({ realtimeInput: { audio: { data: bytesToBase64(pcm), mimeType: `audio/pcm;rate=${MIC_RATE}` } } }, true);
  });

  // Создаём WebSocket строго ПОСЛЕ await attachMicCapture, чтобы onopen не сработал до подписки.
  socket = new WebSocket(`${LIVE_WS_URL}?access_token=${encodeURIComponent(token)}`);

  const canvas = document.createElement('canvas');
  let encodingFrame = false;
  const frameTimer = window.setInterval(() => {
    if (!ready || stopped || encodingFrame || !video.videoWidth) return;
    if (!socket || socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > MAX_WS_BUFFERED) return;
    const scale = Math.min(1, FRAME_MAX_SIDE / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const context = canvas.getContext('2d');
    if (!context) return;
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    encodingFrame = true;
    canvas.toBlob(
      (blob) => {
        encodingFrame = false;
        if (!blob || stopped || !ready) return;
        void blob.arrayBuffer().then((buf) => {
          if (stopped || !ready) return;
          send({ realtimeInput: { video: { data: bytesToBase64(new Uint8Array(buf)), mimeType: 'image/jpeg' } } }, true);
        });
      },
      'image/jpeg',
      0.55,
    );
  }, FRAME_INTERVAL_MS);

  const hush = () => {
    playing.forEach((node) => {
      try {
        node.stop();
      } catch {
        // Уже отыграл.
      }
    });
    playing.clear();
    playAt = 0;
  };

  const play = (base64: string) => {
    const samples = pcm16Base64ToFloat(base64);
    if (samples.length === 0) return;
    if (audioContext.state === 'suspended') void audioContext.resume().catch(() => undefined);
    const buffer = audioContext.createBuffer(1, samples.length, SPEAKER_RATE);
    buffer.getChannelData(0).set(samples);
    const node = audioContext.createBufferSource();
    node.buffer = buffer;
    node.connect(audioContext.destination);
    playAt = Math.max(playAt, audioContext.currentTime + 0.05);
    node.start(playAt);
    playAt += buffer.duration;
    playing.add(node);
    node.onended = () => playing.delete(node);
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    window.clearInterval(frameTimer);
    window.clearTimeout(readyTimer);
    hush();
    detachMic();
    stream.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) socket.close(1000);
    void audioContext.close().catch(() => undefined);
    handlers.onState('ended');
  };

  const begin = () => {
    if (ready || stopped) return;
    ready = true;
    handlers.onState('listening');
  };
  let readyTimer = 0;

  handlers.onState('connecting');
  socket.onopen = () => {
    send(setupMessage(model));
    readyTimer = window.setTimeout(begin, READY_FALLBACK_MS);
  };
  socket.onmessage = (message) => {
    void (async () => {
      const text = typeof message.data === 'string' ? message.data : await (message.data as Blob).text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        return;
      }
      // Любое первое сообщение сервера после настройки значит, что он готов слушать.
      begin();
      const event = parseServerMessage(parsed);
      if (event.interrupted) hush();
      event.audio.forEach(play);
      if (event.heard) handlers.onText('you', event.heard);
      if (event.said) handlers.onText('assistant', event.said);
      if (event.toolCalls.length > 0) {
        const responses = event.toolCalls.map((call) => {
          if (call.name === 'save_measure') handlers.onMeasure(measureFromArgs(call.args));
          return { id: call.id, name: call.name, response: { result: call.name === 'save_measure' ? 'saved' : 'unknown' } };
        });
        send({ toolResponse: { functionResponses: responses } });
      }
      if (event.goAway) handlers.onError('Разговор скоро закончится: сервис закрывает длинные разговоры. Начните новый.');
    })();
  };
  socket.onerror = () => {
    if (!stopped) handlers.onError('Связь с Gemini оборвалась.');
  };
  socket.onclose = (event) => {
    if (stopped) return;
    if (event.code !== 1000) {
      const reason = event.reason ? ` Ответ сервиса: ${event.reason}` : '';
      handlers.onError(`Разговор закрыт (код ${event.code}).${reason}`);
    }
    stop();
  };

  return { stop };
}
