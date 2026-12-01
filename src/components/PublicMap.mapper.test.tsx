import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// Путь картографа в оболочке карты: вход до первого шага, кабинет, очередь проверки.

vi.mock('../services/supabase', () => ({ isSupabaseConfigured: () => true }));

interface Identity {
  id: string;
  email: string | null;
}
interface AuthState {
  identity: Identity | null;
  live: boolean;
}

const auth = vi.hoisted(() => ({
  /** Кто вошёл к моменту открытия карты. */
  session: null as Identity | null,
  /** Сессия прочитана и годна; false — не обновилась из-за связи. */
  live: true,
  /** Кого устройство помнит ещё до первого слова о входе. */
  remembered: null as Identity | null,
  /** Первое слово о входе ещё не пришло. */
  silent: false,
  listener: null as ((state: AuthState) => void) | null,
}));

vi.mock('../services/publicAuth', () => ({
  rememberedIdentity: vi.fn(() => auth.remembered),
  subscribePublicAuth: vi.fn((onChange: (state: AuthState) => void) => {
    auth.listener = onChange;
    if (!auth.silent) {
      const state: AuthState = { identity: auth.session, live: auth.session ? auth.live : false };
      void Promise.resolve().then(() => onChange(state));
    }
    return () => undefined;
  }),
  maskEmailDomain: (email: string) => `${email.slice(0, 1)}***`,
  signOutPublicUser: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../services/places', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/places')>()),
  fetchPublishedPlaces: vi.fn().mockResolvedValue([]),
  fetchPlaceById: vi.fn().mockResolvedValue(null),
}));

vi.mock('../services/moderation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/moderation')>()),
  fetchMapperAccount: vi.fn(),
  fetchModerationQueue: vi.fn(),
  fetchMySubmissions: vi.fn().mockResolvedValue([]),
  countMyPending: vi.fn().mockResolvedValue(0),
}));

vi.mock('./map/MapLibreMap', () => ({ MapLibreMap: () => <div data-testid="mock-map" /> }));
vi.mock('./PublicAddSheet', () => ({ PublicAddSheet: () => null }));
vi.mock('./EmailOtpSheet', () => ({
  EmailOtpSheet: ({ open, onVerified }: { open: boolean; onVerified: () => void }) =>
    open ? (
      <button type="button" onClick={onVerified}>
        Mock verify OTP
      </button>
    ) : null,
}));
vi.mock('./mapper/MapperFlow', () => ({ MapperFlow: () => <div role="dialog" aria-label="Новый объект" /> }));
vi.mock('./mapper/ModerationQueue', () => ({
  ModerationQueue: () => <div role="dialog" aria-label="Очередь проверки" />,
}));

import { countMyPending, fetchMapperAccount, fetchModerationQueue } from '../services/moderation';
import { PublicMap } from './PublicMap';

const SESSION: Identity = { id: 'u3', email: 'moderator@example.test' };
const PROFILE = { id: 'u3', role: 'public_user', karma: 0, karmaStatus: 'pedestrian' };

describe('PublicMap: путь картографа', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/?mapper=1');
    auth.session = null;
    auth.live = true;
    auth.remembered = null;
    auth.silent = false;
    vi.mocked(fetchMapperAccount).mockReset();
    vi.mocked(fetchModerationQueue).mockClear();
    vi.mocked(countMyPending).mockClear();
    vi.mocked(fetchMapperAccount).mockResolvedValue(null);
    vi.mocked(fetchModerationQueue).mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    window.history.replaceState(null, '', '/');
  });

  it('без входа «Добавить объект» сначала ведёт ко входу, потом открывает шаги', async () => {
    const user = userEvent.setup();
    render(<PublicMap />);

    await user.click(await screen.findByRole('button', { name: /Добавить объект/ }));
    expect(screen.queryByRole('dialog', { name: 'Новый объект' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Mock verify OTP' }));
    expect(await screen.findByRole('dialog', { name: 'Новый объект' })).toBeTruthy();
  });

  it('вошедший картограф попадает в шаги сразу', async () => {
    auth.session = SESSION;
    const user = userEvent.setup();
    render(<PublicMap />);

    await screen.findByRole('button', { name: /Добавить объект/ });
    await vi.waitFor(() => expect(fetchMapperAccount).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: /Добавить объект/ }));
    expect(await screen.findByRole('dialog', { name: 'Новый объект' })).toBeTruthy();
  });

  // Слово Алхаса 30.11: без входа «Кабинет» сразу открывает окно входа, промежуточного экрана нет.
  it('без входа «Кабинет» сразу открывает окно входа, после кода ведёт в кабинет', async () => {
    const user = userEvent.setup();
    render(<PublicMap />);

    await user.click(await screen.findByRole('button', { name: 'Кабинет' }));
    expect(screen.queryByRole('dialog', { name: 'Кабинет' })).toBeNull();
    expect(screen.queryByText(/Войдите, чтобы/)).toBeNull();

    vi.mocked(fetchMapperAccount).mockResolvedValue(PROFILE);
    act(() => auth.listener?.({ identity: SESSION, live: true }));
    await user.click(screen.getByRole('button', { name: 'Mock verify OTP' }));
    expect(await screen.findByRole('dialog', { name: 'Кабинет' })).toBeTruthy();
    expect(await screen.findByText('Мои объекты')).toBeTruthy();
  });

  it('вход пропал при открытом кабинете: кабинет закрывается', async () => {
    auth.session = SESSION;
    vi.mocked(fetchMapperAccount).mockResolvedValue(PROFILE);
    const user = userEvent.setup();
    render(<PublicMap />);

    await vi.waitFor(() => expect(fetchMapperAccount).toHaveBeenCalled());
    await user.click(await screen.findByRole('button', { name: 'Кабинет' }));
    expect(await screen.findByRole('dialog', { name: 'Кабинет' })).toBeTruthy();

    act(() => auth.listener?.({ identity: null, live: false }));
    await vi.waitFor(() => expect(screen.queryByRole('dialog', { name: 'Кабинет' })).toBeNull());
  });

  // Слово Алхаса 30.11: одного входа достаточно, пока человек сам не вышел.
  it('человек входил раньше, сессия ещё читается: «Кабинет» открывает кабинет, а не окно входа', async () => {
    auth.remembered = SESSION;
    auth.silent = true;
    const user = userEvent.setup();
    render(<PublicMap />);

    await user.click(await screen.findByRole('button', { name: 'Кабинет' }));
    const cabinet = await screen.findByRole('dialog', { name: 'Кабинет' });
    expect(cabinet.textContent).toContain('Загружаем');
    expect(screen.queryByRole('button', { name: 'Mock verify OTP' })).toBeNull();
    // Пока сессия не прочитана, сервер о человеке не спрашиваем.
    expect(fetchMapperAccount).not.toHaveBeenCalled();
  });

  it('человек входил раньше, сессия ещё читается: «Добавить объект» открывает шаги сразу', async () => {
    auth.remembered = SESSION;
    auth.silent = true;
    const user = userEvent.setup();
    render(<PublicMap />);

    await user.click(await screen.findByRole('button', { name: /Добавить объект/ }));
    expect(await screen.findByRole('dialog', { name: 'Новый объект' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Mock verify OTP' })).toBeNull();
  });

  it('сессия не обновилась из-за связи: человек остаётся вошедшим, кабинет говорит про связь', async () => {
    auth.remembered = SESSION;
    auth.session = SESSION;
    auth.live = false;
    const user = userEvent.setup();
    render(<PublicMap />);

    await user.click(await screen.findByRole('button', { name: 'Кабинет' }));
    expect(await screen.findByText(/Кабинет не загрузился/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Mock verify OTP' })).toBeNull();
    expect(fetchMapperAccount).not.toHaveBeenCalled();
    expect(countMyPending).not.toHaveBeenCalled();

    // Связь вернулась, сессия обновилась: кабинет дочитывается сам.
    vi.mocked(fetchMapperAccount).mockResolvedValue(PROFILE);
    act(() => auth.listener?.({ identity: SESSION, live: true }));
    expect(await screen.findByText('Мои объекты')).toBeTruthy();
    expect(screen.queryByText(/Кабинет не загрузился/)).toBeNull();
  });

  it('профиль не загрузился: повторное открытие кабинета читает его заново', async () => {
    auth.session = SESSION;
    vi.mocked(fetchMapperAccount).mockRejectedValue(new Error('network'));
    const user = userEvent.setup();
    render(<PublicMap />);

    await user.click(await screen.findByRole('button', { name: 'Кабинет' }));
    expect(await screen.findByText(/Кабинет не загрузился/)).toBeTruthy();

    vi.mocked(fetchMapperAccount).mockResolvedValue(PROFILE);
    await user.click(screen.getByRole('button', { name: 'Назад' }));
    await user.click(await screen.findByRole('button', { name: 'Кабинет' }));
    expect(await screen.findByText('Мои объекты')).toBeTruthy();
  });

  it('модератор из кабинета открывает очередь проверки', async () => {
    auth.session = SESSION;
    vi.mocked(fetchMapperAccount).mockResolvedValue({ id: 'u3', role: 'admin', karma: 0, karmaStatus: 'pedestrian' });
    vi.mocked(fetchModerationQueue).mockResolvedValue([{}, {}] as never);
    const user = userEvent.setup();
    render(<PublicMap />);

    await vi.waitFor(() => expect(fetchMapperAccount).toHaveBeenCalled());
    await user.click(await screen.findByRole('button', { name: 'Кабинет' }));
    const queue = await screen.findByRole('button', { name: /Очередь проверки/ });
    await vi.waitFor(() => expect(queue.textContent).toContain('Ждут решения: 2'));
    await user.click(queue);
    expect(screen.getByRole('dialog', { name: 'Очередь проверки' })).toBeTruthy();
  });

  it('обычный картограф очередь не видит', async () => {
    auth.session = SESSION;
    vi.mocked(fetchMapperAccount).mockResolvedValue({ id: 'u1', role: 'public_user', karma: 5, karmaStatus: 'pedestrian' });
    const user = userEvent.setup();
    render(<PublicMap />);

    await vi.waitFor(() => expect(fetchMapperAccount).toHaveBeenCalled());
    await user.click(await screen.findByRole('button', { name: 'Кабинет' }));
    await screen.findByText('Мои объекты');
    expect(screen.queryByRole('button', { name: /Очередь проверки/ })).toBeNull();
    expect(fetchModerationQueue).not.toHaveBeenCalled();
  });
});

describe('PublicMap, живая оболочка: одна кнопка на карте', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/?mapper=1');
    document.documentElement.dataset.skin = 'living';
    auth.session = SESSION;
    auth.live = true;
    auth.remembered = null;
    auth.silent = false;
    vi.mocked(fetchMapperAccount).mockClear();
    vi.mocked(fetchMapperAccount).mockResolvedValue(null);
    vi.mocked(fetchModerationQueue).mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    delete document.documentElement.dataset.skin;
    window.history.replaceState(null, '', '/');
  });

  it('плашек «Сегодня» и «+ Добавить объект» нет, объект добавляет центральная кнопка', async () => {
    const user = userEvent.setup();
    render(<PublicMap />);

    const add = await screen.findByRole('button', { name: 'Добавить объект' });
    expect(add.className).toBe('lv-dome');
    expect(screen.queryByRole('button', { name: /Сегодня/ })).toBeNull();
    expect(screen.queryByText('+ Добавить объект')).toBeNull();
    // Отдельного входа к помощнику на карте нет.
    expect(screen.queryByRole('button', { name: /Ассистент/ })).toBeNull();

    await vi.waitFor(() => expect(fetchMapperAccount).toHaveBeenCalled());
    await user.click(add);
    expect(await screen.findByRole('dialog', { name: 'Новый объект' })).toBeTruthy();
  });

  // Слово Алхаса 30.11: по числу на кнопке видно, что в кабинете лежат отправленные объекты.
  it('на кнопке «Кабинет» стоит число своих объектов на проверке', async () => {
    vi.mocked(countMyPending).mockResolvedValue(3);
    render(<PublicMap />);

    const cabinet = await screen.findByRole('button', { name: 'Кабинет, на проверке: 3' });
    expect(cabinet.querySelector('.footer-badge')?.textContent).toBe('3');
    expect(countMyPending).toHaveBeenCalledWith('u3');
    vi.mocked(countMyPending).mockResolvedValue(0);
  });

  it('без входа объекты на проверке не считаются и числа нет', async () => {
    auth.session = null;
    vi.mocked(countMyPending).mockClear();
    render(<PublicMap />);

    const cabinet = await screen.findByRole('button', { name: 'Кабинет' });
    expect(cabinet.querySelector('.footer-badge')).toBeNull();
    expect(countMyPending).not.toHaveBeenCalled();
  });

  it('без входа центральная кнопка сначала ведёт ко входу', async () => {
    auth.session = null;
    const user = userEvent.setup();
    render(<PublicMap />);

    await user.click(await screen.findByRole('button', { name: 'Добавить объект' }));
    expect(screen.queryByRole('dialog', { name: 'Новый объект' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Mock verify OTP' }));
    expect(await screen.findByRole('dialog', { name: 'Новый объект' })).toBeTruthy();
  });
});
