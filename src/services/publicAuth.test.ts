import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';
import { AuthApiError, AuthRetryableFetchError, type Session } from '@supabase/supabase-js';
import {
  isValidEmail,
  isValidOtpCode,
  normalizeEmail,
  otpResendRemainingMs,
  OTP_RESEND_COOLDOWN_MS,
  requestEmailOtp,
  verifyEmailOtp,
  signOutPublicUser,
  maskEmailDomain,
  rememberedIdentity,
  subscribePublicAuth,
  SLOW_AUTH_MS,
  type PublicAuthState,
} from './publicAuth';

const signInWithOtp = vi.fn();
const verifyOtp = vi.fn();
const signOut = vi.fn();
const getSession = vi.fn();
const unsubscribe = vi.fn();
type AuthListener = (event: string, session: Session | null) => void;
const listeners: AuthListener[] = [];
const onAuthStateChange = vi.fn((listener: AuthListener) => {
  listeners.push(listener);
  return { data: { subscription: { unsubscribe } } };
});

vi.mock('./supabase', () => ({
  isSupabaseConfigured: () => true,
  getSupabaseClient: () => ({
    auth: { signInWithOtp, verifyOtp, signOut, getSession, onAuthStateChange },
  }),
}));

describe('normalizeEmail', () => {
  it('trims and lowercases', () => {
    expect(normalizeEmail('  User@Example.COM ')).toBe('user@example.com');
  });
});

describe('isValidEmail', () => {
  it('accepts a trimmed valid address', () => {
    expect(isValidEmail('user@example.com')).toBe(true);
  });

  it('rejects empty and malformed addresses', () => {
    expect(isValidEmail('')).toBe(false);
    expect(isValidEmail('not-an-email')).toBe(false);
    expect(isValidEmail('@missing.local')).toBe(false);
  });
});

describe('isValidOtpCode', () => {
  it('accepts six digits, and the former eight while the project setting is being switched', () => {
    // Шесть цифр — новая длина; восемь — прежняя, пока настройка не переключена.
    expect(isValidOtpCode('123456')).toBe(true);
    expect(isValidOtpCode('12345678')).toBe(true);
    expect(isValidOtpCode('12345')).toBe(false);
    expect(isValidOtpCode('1234567')).toBe(false);
    expect(isValidOtpCode('123456789')).toBe(false);
    expect(isValidOtpCode('12a45678')).toBe(false);
  });
});

describe('otpResendRemainingMs', () => {
  it('returns zero after cooldown elapsed', () => {
    const now = 100_000;
    expect(otpResendRemainingMs(now - OTP_RESEND_COOLDOWN_MS, now)).toBe(0);
  });

  it('returns remaining milliseconds during cooldown', () => {
    const now = 100_000;
    expect(otpResendRemainingMs(now - 10_000, now)).toBe(OTP_RESEND_COOLDOWN_MS - 10_000);
  });
});

describe('requestEmailOtp', () => {
  beforeEach(() => {
    signInWithOtp.mockReset();
  });

  it('calls signInWithOtp with shouldCreateUser true', async () => {
    signInWithOtp.mockResolvedValueOnce({ error: null });
    const result = await requestEmailOtp('user@example.com');
    expect(result.ok).toBe(true);
    expect(signInWithOtp).toHaveBeenCalledWith({
      email: 'user@example.com',
      options: { shouldCreateUser: true },
    });
  });

  it('returns validation error for invalid email without calling Supabase', async () => {
    const result = await requestEmailOtp('bad');
    expect(result.ok).toBe(false);
    expect(signInWithOtp).not.toHaveBeenCalled();
  });

  it('surfaces Supabase errors', async () => {
    signInWithOtp.mockResolvedValueOnce({ error: { message: 'rate limited' } });
    const result = await requestEmailOtp('user@example.com');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('rate limited');
  });
});

describe('verifyEmailOtp', () => {
  beforeEach(() => {
    verifyOtp.mockReset();
  });

  it('calls verifyOtp with email type and normalized email', async () => {
    verifyOtp.mockResolvedValueOnce({
      data: { session: { user: { id: 'u1', email: 'user@example.com' } } },
      error: null,
    });
    const session = await verifyEmailOtp(' User@Example.com ', '65432109');
    expect(session?.user.id).toBe('u1');
    expect(verifyOtp).toHaveBeenCalledWith({
      email: 'user@example.com',
      token: '65432109',
      type: 'email',
    });
  });

  it('returns null on invalid code shape', async () => {
    const session = await verifyEmailOtp('user@example.com', 'abc');
    expect(session).toBeNull();
    expect(verifyOtp).not.toHaveBeenCalled();
  });
});

describe('signOutPublicUser', () => {
  beforeEach(() => {
    signOut.mockReset();
    localStorage.clear();
  });

  it('calls auth.signOut', async () => {
    signOut.mockResolvedValueOnce({ error: null });
    await signOutPublicUser();
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it('falls back to local signOut and clears remembered identity when offline', async () => {
    localStorage.setItem('goapsny_identity_v1', JSON.stringify({ id: 'u1', email: 'user@example.com' }));
    signOut
      .mockResolvedValueOnce({ error: new AuthRetryableFetchError('Failed to fetch', 0) })
      .mockResolvedValueOnce({ error: null });

    await signOutPublicUser();

    expect(rememberedIdentity()).toBeNull();
    expect(signOut).toHaveBeenNthCalledWith(1);
    expect(signOut).toHaveBeenNthCalledWith(2, { scope: 'local' });
  });
});

describe('maskEmailDomain', () => {
  it('masks local part and keeps domain', () => {
    expect(maskEmailDomain('user@example.com')).toBe('u***@example.com');
  });
});

// Слово Алхаса 30.11: одного входа достаточно, пока человек сам не вышел.
describe('subscribePublicAuth: вход живёт, пока человек сам не вышел', () => {
  const SESSION = { user: { id: 'u1', email: 'user@example.com' } } as unknown as Session;
  const IDENTITY = { id: 'u1', email: 'user@example.com' };
  const offline = () => ({ data: { session: null }, error: new AuthRetryableFetchError('Failed to fetch', 0) });
  let states: PublicAuthState[];
  let stop: () => void;

  const fire = (event: string, session: Session | null) => listeners[listeners.length - 1](event, session);

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    getSession.mockReset();
    unsubscribe.mockReset();
    listeners.length = 0;
    states = [];
    stop = subscribePublicAuth((state) => states.push(state));
  });

  afterEach(() => {
    stop();
    vi.useRealTimers();
    localStorage.clear();
  });

  it('сессия пришла: человек вошёл, и устройство его запоминает', () => {
    expect(rememberedIdentity()).toBeNull();
    fire('INITIAL_SESSION', SESSION);
    expect(states).toEqual([{ identity: IDENTITY, live: true }]);
    expect(rememberedIdentity()).toEqual(IDENTITY);
  });

  it('сессия не обновилась из-за связи: человек остаётся вошедшим', async () => {
    fire('SIGNED_IN', SESSION);
    getSession.mockResolvedValue(offline());

    fire('INITIAL_SESSION', null);
    await vi.advanceTimersByTimeAsync(0);

    expect(states.at(-1)).toEqual({ identity: IDENTITY, live: false });
    expect(rememberedIdentity()).toEqual(IDENTITY);
  });

  it('обращение к сессии упало: решаем по тому, что помним', async () => {
    fire('SIGNED_IN', SESSION);
    getSession.mockRejectedValue(new Error('storage is closed'));

    fire('INITIAL_SESSION', null);
    await vi.advanceTimersByTimeAsync(0);

    expect(states.at(-1)).toEqual({ identity: IDENTITY, live: false });
  });

  it('событие без сессии, а сессия на месте: человек вошёл', async () => {
    getSession.mockResolvedValue({ data: { session: SESSION }, error: null });

    fire('INITIAL_SESSION', null);
    await vi.advanceTimersByTimeAsync(0);

    expect(states).toEqual([{ identity: IDENTITY, live: true }]);
  });

  it('сессии в хранилище нет: человек не вошёл, память о входе стирается', async () => {
    fire('SIGNED_IN', SESSION);
    getSession.mockResolvedValue({ data: { session: null }, error: null });

    fire('INITIAL_SESSION', null);
    await vi.advanceTimersByTimeAsync(0);

    expect(states.at(-1)).toEqual({ identity: null, live: false });
    expect(rememberedIdentity()).toBeNull();
  });

  it('сервер отверг сессию: человек не вошёл', async () => {
    fire('SIGNED_IN', SESSION);
    getSession.mockResolvedValue({
      data: { session: null },
      error: new AuthApiError('Invalid Refresh Token', 400, 'refresh_token_not_found'),
    });

    fire('INITIAL_SESSION', null);
    await vi.advanceTimersByTimeAsync(0);

    expect(states.at(-1)).toEqual({ identity: null, live: false });
    expect(rememberedIdentity()).toBeNull();
  });

  it('человек вышел сам: память о входе стирается сразу, сессию не переспрашиваем', () => {
    fire('SIGNED_IN', SESSION);
    fire('SIGNED_OUT', null);

    expect(states.at(-1)).toEqual({ identity: null, live: false });
    expect(rememberedIdentity()).toBeNull();
    expect(getSession).not.toHaveBeenCalled();
  });

  it('библиотека молчит дольше нескольких секунд: говорим то, что помним', async () => {
    localStorage.setItem('goapsny_identity_v1', JSON.stringify(IDENTITY));

    await vi.advanceTimersByTimeAsync(SLOW_AUTH_MS - 1);
    expect(states).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(states).toEqual([{ identity: IDENTITY, live: false }]);
  });

  it('библиотека ответила вовремя: лишнего слова через несколько секунд нет', async () => {
    fire('INITIAL_SESSION', SESSION);
    await vi.advanceTimersByTimeAsync(SLOW_AUTH_MS);
    expect(states).toEqual([{ identity: IDENTITY, live: true }]);
  });

  it('связь вернулась: сессию обновляем сразу', async () => {
    fire('SIGNED_IN', SESSION);
    getSession.mockResolvedValue(offline());
    fire('INITIAL_SESSION', null);
    await vi.advanceTimersByTimeAsync(0);
    expect(states.at(-1)?.live).toBe(false);

    getSession.mockResolvedValue({ data: { session: SESSION }, error: null });
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);

    expect(states.at(-1)).toEqual({ identity: IDENTITY, live: true });
  });

  it('сессия жива: возврат связи её не переспрашивает', async () => {
    fire('SIGNED_IN', SESSION);
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(getSession).not.toHaveBeenCalled();
  });

  it('после отписки карта ничего не получает', async () => {
    stop();
    fire('SIGNED_IN', SESSION);
    await vi.advanceTimersByTimeAsync(SLOW_AUTH_MS);
    expect(states).toEqual([]);
    expect(unsubscribe).toHaveBeenCalled();
  });
});

describe('rememberedIdentity', () => {
  afterEach(() => localStorage.clear());

  it('испорченная запись читается как «никто не входил»', () => {
    localStorage.setItem('goapsny_identity_v1', '{not json');
    expect(rememberedIdentity()).toBeNull();
    localStorage.setItem('goapsny_identity_v1', JSON.stringify({ email: 'user@example.com' }));
    expect(rememberedIdentity()).toBeNull();
  });

  it('запись без почты годится: человека узнаём по идентификатору', () => {
    localStorage.setItem('goapsny_identity_v1', JSON.stringify({ id: 'u1' }));
    expect(rememberedIdentity()).toEqual({ id: 'u1', email: null });
  });
});
