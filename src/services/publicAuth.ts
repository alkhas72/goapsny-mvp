import { isAuthRetryableFetchError, type Session } from '@supabase/supabase-js';
import { getSupabaseClient, isSupabaseConfigured } from './supabase';

export const OTP_RESEND_COOLDOWN_MS = 60_000;
/**
 * Длина кода из письма: шесть цифр (слово Алхаса 25.11, было восемь).
 * Задаётся настройкой Supabase Auth «Email OTP Length», см. supabase/config.toml.
 */
export const OTP_CODE_LENGTH = 6;
/**
 * Пока настройка боевого проекта не переключена, письмо несёт прежний код
 * из восьми цифр. Поле принимает оба, чтобы вход не ломался в день перехода.
 */
export const OTP_CODE_MAX_LENGTH = 8;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OTP_PATTERN = new RegExp(`^(\\d{${OTP_CODE_LENGTH}}|\\d{${OTP_CODE_MAX_LENGTH}})$`);

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  const normalized = normalizeEmail(email);
  return normalized.length > 0 && EMAIL_PATTERN.test(normalized);
}

export function isValidOtpCode(code: string): boolean {
  return OTP_PATTERN.test(code.trim());
}

export function otpResendRemainingMs(lastSentAt: number | null, now = Date.now()): number {
  if (lastSentAt == null) return 0;
  return Math.max(0, OTP_RESEND_COOLDOWN_MS - (now - lastSentAt));
}

export function maskEmailDomain(email: string): string {
  const normalized = normalizeEmail(email);
  const [local, domain] = normalized.split('@');
  if (!local || !domain) return '***';
  const visible = local.slice(0, 1);
  return `${visible}***@${domain}`;
}

export type OtpRequestResult =
  | { ok: true }
  | { ok: false; error: string };

export async function requestEmailOtp(email: string): Promise<OtpRequestResult> {
  if (!isSupabaseConfigured()) {
    return { ok: false, error: 'Supabase is not configured' };
  }
  if (!isValidEmail(email)) {
    return { ok: false, error: 'Введите корректный email' };
  }

  const supabase = getSupabaseClient();
  const { error } = await supabase.auth.signInWithOtp({
    email: normalizeEmail(email),
    options: { shouldCreateUser: true },
  });

  if (error) {
    return { ok: false, error: error.message };
  }
  return { ok: true };
}

export async function verifyEmailOtp(email: string, token: string): Promise<Session | null> {
  if (!isSupabaseConfigured() || !isValidEmail(email) || !isValidOtpCode(token)) {
    return null;
  }

  const supabase = getSupabaseClient();
  const { data, error } = await supabase.auth.verifyOtp({
    email: normalizeEmail(email),
    token: token.trim(),
    type: 'email',
  });

  if (error || !data.session) {
    return null;
  }
  return data.session;
}

export async function signOutPublicUser(): Promise<void> {
  forgetIdentity();
  if (!isSupabaseConfigured()) return;
  const supabase = getSupabaseClient();
  try {
    const result = await supabase.auth.signOut();
    if (result?.error) {
      await supabase.auth.signOut({ scope: 'local' });
    }
  } catch {
    await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
  }
}

/** Кто вошёл на этом устройстве: этого хватает, чтобы открыть кабинет и найти отложенные объекты. */
export interface PublicIdentity {
  id: string;
  email: string | null;
}

/** Что карта знает о входе. */
export interface PublicAuthState {
  identity: PublicIdentity | null;
  /** Сессия прочитана и годна прямо сейчас; false — её ещё не дочитали или нет связи. */
  live: boolean;
}

const IDENTITY_KEY = 'goapsny_identity_v1';
/**
 * При слабой связи библиотека обновляет сессию до полуминуты. Столько человека
 * на «Загружаем…» не держим: через это время говорим то, что помним.
 */
export const SLOW_AUTH_MS = 4000;

function identityStore(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * Кто входил на этом устройстве и сам не выходил. Читается сразу, без сети.
 * Слово Алхаса 30.11: одного входа достаточно, пока человек сам не вышел.
 * Поэтому человеку, чья сессия ещё не прочитана или не обновилась из-за слабой
 * связи, окно входа не показывается: он остаётся вошедшим, пока Supabase прямо
 * не скажет, что сессии больше нет.
 */
export function rememberedIdentity(): PublicIdentity | null {
  try {
    const raw = identityStore()?.getItem(IDENTITY_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as { id?: unknown; email?: unknown } | null;
    if (!value || typeof value.id !== 'string' || !value.id) return null;
    return { id: value.id, email: typeof value.email === 'string' ? value.email : null };
  } catch {
    return null;
  }
}

function rememberIdentity(session: Session): PublicIdentity {
  const identity: PublicIdentity = { id: session.user.id, email: session.user.email ?? null };
  try {
    identityStore()?.setItem(IDENTITY_KEY, JSON.stringify(identity));
  } catch {
    // Хранилище закрыто (частный режим): вход живёт, пока открыта страница.
  }
  return identity;
}

function forgetIdentity(): void {
  try {
    identityStore()?.removeItem(IDENTITY_KEY);
  } catch {
    // Забывать нечего.
  }
}

/**
 * Следит за входом. Сразу после подписки сообщает, кто вошёл, и дальше при
 * каждой перемене. Событие без сессии выходом не считается, пока это не
 * подтвердилось: при слабой связи обновление сессии просто откладывается.
 */
export function subscribePublicAuth(onChange: (state: PublicAuthState) => void): () => void {
  if (!isSupabaseConfigured()) {
    onChange({ identity: null, live: false });
    return () => undefined;
  }
  const supabase = getSupabaseClient();
  let active = true;
  let spoken = false;
  let live = false;
  const emit = (state: PublicAuthState) => {
    if (!active) return;
    spoken = true;
    live = state.live;
    onChange(state);
  };

  // Событие пришло без сессии, но человек не выходил: спрашиваем ещё раз.
  const settle = async () => {
    try {
      const { data, error } = await supabase.auth.getSession();
      if (data.session) {
        emit({ identity: rememberIdentity(data.session), live: true });
        return;
      }
      if (!error || !isAuthRetryableFetchError(error)) {
        // Сессии в хранилище нет или сервер её отверг: человек действительно не вошёл.
        forgetIdentity();
        emit({ identity: null, live: false });
        return;
      }
    } catch {
      // Хранилище или сеть не ответили: решаем по тому, что помним.
    }
    emit({ identity: rememberedIdentity(), live: false });
  };

  const { data } = supabase.auth.onAuthStateChange((event, session) => {
    if (session) {
      emit({ identity: rememberIdentity(session), live: true });
    } else if (event === 'SIGNED_OUT') {
      forgetIdentity();
      emit({ identity: null, live: false });
    } else {
      // Внутри обработчика Supabase нельзя ждать другие вызовы auth: откладываем.
      setTimeout(() => void settle(), 0);
    }
  });

  const slow = setTimeout(() => {
    if (!spoken) emit({ identity: rememberedIdentity(), live: false });
  }, SLOW_AUTH_MS);
  // Связь вернулась: сессию обновляем сразу, не дожидаясь очередной попытки библиотеки.
  const onOnline = () => {
    if (!live) void settle();
  };
  const target = typeof window === 'undefined' ? null : window;
  target?.addEventListener('online', onOnline);

  return () => {
    active = false;
    clearTimeout(slow);
    target?.removeEventListener('online', onOnline);
    data.subscription.unsubscribe();
  };
}
