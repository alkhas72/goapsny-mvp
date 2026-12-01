import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MapFooter } from './MapFooter';

describe('MapFooter: вход в кабинет', () => {
  afterEach(cleanup);

  it('ничего не лежит: кружка нет', () => {
    render(<MapFooter onCabinet={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Кабинет' }).querySelector('.footer-badge')).toBeNull();
  });

  // Слово Алхаса 30.11: число на кнопке говорит, сколько объектов человека на рассмотрении.
  it('объекты на проверке: у входа в кабинет кружок с их числом', async () => {
    const user = userEvent.setup();
    const onCabinet = vi.fn();
    render(<MapFooter onCabinet={onCabinet} review={3} />);

    const cabinet = screen.getByRole('button', { name: 'Кабинет, на проверке: 3' });
    expect(cabinet.querySelector('.footer-badge')?.textContent).toBe('3');
    await user.click(cabinet);
    expect(onCabinet).toHaveBeenCalledTimes(1);
  });

  it('ждут отправки с устройства: тоже в числе', () => {
    render(<MapFooter onCabinet={vi.fn()} waiting={2} />);
    expect(screen.getByRole('button', { name: 'Кабинет, ждут отправки: 2' }).textContent).toContain('2');
  });

  it('и на проверке, и ждут отправки: число общее, подпись раздельная', () => {
    render(<MapFooter onCabinet={vi.fn()} review={3} waiting={2} />);
    const cabinet = screen.getByRole('button', { name: 'Кабинет, на проверке: 3, ждут отправки: 2' });
    expect(cabinet.querySelector('.footer-badge')?.textContent).toBe('5');
  });

  it('внешних ссылок на карте нет: они живут в меню', () => {
    render(<MapFooter onCabinet={vi.fn()} />);
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('большое число не ломает кружок', () => {
    render(<MapFooter onCabinet={vi.fn()} review={140} />);
    expect(screen.getByRole('button', { name: 'Кабинет, на проверке: 140' }).textContent).toContain('99+');
  });
});
