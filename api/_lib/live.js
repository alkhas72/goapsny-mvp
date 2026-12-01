// Gemini Live: настройка разговора и выпуск короткого токена.
//
// Проверено 25.11.2026 по справочнику Google (api-reference/generate-content/
// create-token) и на живом ответе сервиса: токен выдаёт POST /v1beta/auth_tokens
// с ключом в x-goog-api-key; настройка разговора лежит в поле
// bidiGenerateContentSetup (имя liveConnectConstraints из примера в
// документации сервис отвергает); сам токен приходит в поле name. Если
// fieldMask пуст, разговор идёт с настройкой из токена, а настройка,
// присланная браузером, не учитывается. Поэтому указание и функция живут
// здесь, на сервере; src/services/geminiLive.ts держит такую же копию, их
// сверяет tests/api/live-setup.test.ts.

export const TOKEN_URL = 'https://generativelanguage.googleapis.com/v1beta/auth_tokens';
export const DEFAULT_LIVE_MODEL = 'gemini-3.8-live';

/** Минута, чтобы начать разговор; полчаса на сам разговор. */
export const START_WINDOW_MS = 60 * 1000;
export const SESSION_WINDOW_MS = 30 * 60 * 1000;

export const LIVE_INSTRUCTION = [
  'Ты цифровой помощник координатора карты доступности GoApsny (Абхазия). Говоришь по-русски, коротко и по делу.',
  'Координатор показывает объект камерой и комментирует голосом. Помоги зафиксировать факты входа и здания для человека на коляске:',
  'сколько ступеней, высота самой высокой ступени, ширина дверного проёма, пандус, поручни, лифт, парковка, проходы внутри, туалет.',
  'Не угадывай название и категорию по видео; записывай name и category в save_measure только если человек сам явно назвал их голосом.',
  'Сантиметры оценивай по знакомым предметам в кадре и называй как примерные. Если видно плохо, мягко попроси показать ближе.',
  'Граница низкой ступени 5 сантиметров, дверь для коляски от 80 сантиметров.',
  'Когда факты названы и координатор согласен, вызови функцию save_measure. Это предварительный замер, человек сможет поправить любое поле.',
].join(' ');

export const MEASURE_TOOL = {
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

/** Настройка разговора: модель, голосовой ответ, указание, функция, расшифровки. */
export function liveSetup(model) {
  return {
    model: `models/${model}`,
    generationConfig: { responseModalities: ['AUDIO'] },
    systemInstruction: { parts: [{ text: LIVE_INSTRUCTION }] },
    tools: [MEASURE_TOOL],
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    // Без сжатия окна разговор со звуком и видео живёт около двух минут.
    contextWindowCompression: { slidingWindow: {} },
  };
}

/**
 * Одноразовый короткий токен. Ответ: { ok, status, token, model, detail }.
 * detail — текст отказа сервиса (в нём нет ключа), для журнала и проверки.
 */
export async function createLiveToken({ fetchImpl = fetch, env = process.env, now = () => Date.now() } = {}) {
  const model = env.GEMINI_LIVE_MODEL || DEFAULT_LIVE_MODEL;
  const response = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'x-goog-api-key': env.GEMINI_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      uses: 1,
      expireTime: new Date(now() + SESSION_WINDOW_MS).toISOString(),
      newSessionExpireTime: new Date(now() + START_WINDOW_MS).toISOString(),
      bidiGenerateContentSetup: liveSetup(model),
    }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const message = typeof data?.error?.message === 'string' ? data.error.message : '';
    return { ok: false, status: response.status, token: '', model, detail: message.slice(0, 300) };
  }
  const token = typeof data?.name === 'string' ? data.name : '';
  return { ok: Boolean(token), status: response.status, token, model, detail: token ? '' : 'no token in response' };
}
