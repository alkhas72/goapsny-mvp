import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EmailOtpSheet } from './EmailOtpSheet';

const { requestEmailOtp, verifyEmailOtp } = vi.hoisted(() => ({
  requestEmailOtp: vi.fn(),
  verifyEmailOtp: vi.fn(),
}));

vi.mock('../services/publicAuth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/publicAuth')>();
  return {
    ...actual,
    requestEmailOtp,
    verifyEmailOtp,
  };
});

describe('EmailOtpSheet', () => {
  beforeEach(() => {
    requestEmailOtp.mockReset();
    verifyEmailOtp.mockReset();
    requestEmailOtp.mockResolvedValue({ ok: true });
    verifyEmailOtp.mockResolvedValue({ user: { id: 'user-1', email: 'user@example.com' } });
  });

  afterEach(() => {
    cleanup();
  });

  // Текст Алхаса 29.11, слово в слово.
  it('says why registration is needed and where the code comes from', () => {
    render(<EmailOtpSheet open onClose={() => undefined} onVerified={() => undefined} />);
    expect(
      screen.getByText(
        'Для добавления объектов на карту требуется регистрация. Введите свой email и получите шестизначный код подтверждения.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/просмотр карты не требует регистрации/i)).toBeNull();
  });

  it('validates email before requesting a code', async () => {
    const user = userEvent.setup();
    render(<EmailOtpSheet open onClose={() => undefined} onVerified={() => undefined} />);
    await user.click(screen.getByRole('button', { name: /получить код/i }));
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(requestEmailOtp).not.toHaveBeenCalled();
  });

  it('requests OTP and moves to the code step', async () => {
    const user = userEvent.setup();
    render(<EmailOtpSheet open onClose={() => undefined} onVerified={() => undefined} />);
    await user.type(screen.getByRole('textbox', { name: 'Email' }), 'user@example.com');
    await user.click(screen.getByRole('button', { name: /получить код/i }));
    await waitFor(() => {
      expect(requestEmailOtp).toHaveBeenCalledWith('user@example.com');
      expect(screen.getByLabelText(/код из письма/i)).toBeTruthy();
    });
  });

  it('accepts all eight OTP digits and calls onVerified', async () => {
    const onVerified = vi.fn();
    const user = userEvent.setup();
    render(<EmailOtpSheet open onClose={() => undefined} onVerified={onVerified} />);
    await user.type(screen.getByRole('textbox', { name: 'Email' }), 'user@example.com');
    await user.click(screen.getByRole('button', { name: /получить код/i }));
    await screen.findByLabelText(/код из письма/i);
    await user.type(screen.getByLabelText(/код из письма/i), '12345678');
    await user.click(screen.getByRole('button', { name: /подтвердить/i }));
    await waitFor(() => {
      expect(verifyEmailOtp).toHaveBeenCalledWith('user@example.com', '12345678');
      expect(onVerified).toHaveBeenCalled();
    });
  });
});
