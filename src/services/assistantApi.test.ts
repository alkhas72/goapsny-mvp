import { describe, expect, it, vi } from 'vitest';
import { AuthRetryableFetchError } from '@supabase/supabase-js';
import {
  AssistantApiError,
  askAssistantV1,
  assistantErrorText,
  canUseLive,
  fetchLiveToken,
} from './assistantApi';

const getSession = vi.fn();
vi.mock('./supabase', () => ({
  isSupabaseConfigured: () => true,
  getSupabaseClient: () => ({ auth: { getSession } }),
}));

function server(body: unknown, status = 200) {
  return vi.fn(async () => ({ ok: status < 400, status, json: async () => body })) as unknown as typeof fetch;
}
const getToken = async () => 'jwt';

describe('assistantApi', () => {
  it('единый шов v1: шлёт v:1 и нормализует proposals, notes и status', async () => {
    const fetchImpl = server({
      v: 1,
      status: 'ok',
      say: ' Вижу 1 ступень. ',
      proposals: [
        { field: 'steps', value: 1, kind: 'fill', source: 'photo' },
        { field: 'bad', value: null, kind: 'fill', source: 'photo' },
      ],
      notes: ['Справа труба', ''],
      next: 'name',
    });

    const answer = await askAssistantV1(
      { app: 'map', event: 'photo', photoKind: 'entrance', photo: 'BASE64' },
      { getToken, fetchImpl },
    );

    expect(answer).toEqual({
      v: 1,
      status: 'ok',
      say: 'Вижу 1 ступень.',
      proposals: [{ field: 'steps', value: 1, kind: 'fill', source: 'photo' }],
      notes: ['Справа труба'],
      next: 'name',
    });

    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe('/api/assistant');
    expect(JSON.parse(init.body)).toEqual({
      v: 1,
      app: 'map',
      event: 'photo',
      photoKind: 'entrance',
      photo: 'BASE64',
    });
  });

  it('обрыв связи и отказ сервера различаются', async () => {
    const request = { app: 'map' as const, event: 'message' as const, message: 'а' };
    const down = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    await expect(askAssistantV1(request, { getToken, fetchImpl: down })).rejects.toMatchObject({ code: 'network' });
    await expect(
      askAssistantV1(request, { getToken, fetchImpl: server({ error: 'too_many_requests' }, 429) }),
    ).rejects.toMatchObject({ code: 'too_many_requests', status: 429 });
  });

  describe('вход берётся из сессии', () => {
    const request = { app: 'map' as const, event: 'message' as const, message: 'а' };

    it('сессия есть: её токен уходит на сервер', async () => {
      getSession.mockResolvedValue({ data: { session: { access_token: 'live-jwt' } }, error: null });
      const fetchImpl = server({ v: 1, status: 'ok', say: 'Да', proposals: [], notes: [], next: null });

      await askAssistantV1(request, { fetchImpl });

      const [, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
      expect(init.headers.Authorization).toBe('Bearer live-jwt');
    });

    // Слово Алхаса 30.11: одного входа достаточно. Слабая связь не повод звать человека входить заново.
    it('сессия не обновилась из-за связи: это «нет связи», а не «войдите»', async () => {
      getSession.mockResolvedValue({
        data: { session: null },
        error: new AuthRetryableFetchError('Failed to fetch', 0),
      });
      const fetchImpl = server({});

      await expect(askAssistantV1(request, { fetchImpl })).rejects.toMatchObject({ code: 'network' });
      expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('сессии нет: помощник просит войти', async () => {
      getSession.mockResolvedValue({ data: { session: null }, error: null });
      await expect(askAssistantV1(request, { fetchImpl: server({}) })).rejects.toMatchObject({
        code: 'auth_required',
        status: 401,
      });
    });
  });

  it('токен разговора с камерой', async () => {
    const fetchImpl = server({ token: 'auth_tokens/abc', model: 'gemini-3.8-live' });
    expect(await fetchLiveToken({ getToken, fetchImpl })).toEqual({ token: 'auth_tokens/abc', model: 'gemini-3.8-live' });
    await expect(fetchLiveToken({ getToken, fetchImpl: server({ error: 'coordinator_required' }, 403) })).rejects.toMatchObject({
      code: 'coordinator_required',
    });
  });

  it('причины названы по-русски, незнакомая даёт общий текст', () => {
    expect(assistantErrorText(new AssistantApiError('assistant_not_configured'))).toContain('нет ключа модели');
    expect(assistantErrorText(new AssistantApiError('live_not_configured'))).toContain('Gemini');
    expect(assistantErrorText(new Error('boom'))).toBe('Помощник не ответил. Попробуйте ещё раз.');
  });

  it('разговор с камерой показываем координатору, администратору и владельцу', () => {
    expect(canUseLive('coordinator')).toBe(true);
    expect(canUseLive('admin')).toBe(true);
    expect(canUseLive('owner')).toBe(true);
    expect(canUseLive('public_user')).toBe(false);
    expect(canUseLive(null)).toBe(false);
  });
});
