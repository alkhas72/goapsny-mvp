import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MapLegend } from './MapLegend';
import { applyPlaceFilters, type PlaceFilters } from '../../services/places';

const base: PlaceFilters = { categories: [], status: 'all', query: '' };

describe('MapLegend: светофор слева', () => {
  afterEach(cleanup);

  it('три цвета и пурпурная точка, серого нет', () => {
    render(<MapLegend filters={base} onChange={() => {}} />);
    const names = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'));
    expect(names).toEqual(['Доступно', 'Частично', 'Недоступно', 'Приставной пандус']);
  });

  it('первое нажатие раскрывает подписи, второе выбирает и снимает выбор', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(<MapLegend filters={base} onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Доступно' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText('Частично')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Доступно' }));
    expect(onChange).toHaveBeenLastCalledWith({ ...base, status: 'green' });
    rerender(<MapLegend filters={{ ...base, status: 'green' }} onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Доступно' }));
    expect(onChange).toHaveBeenLastCalledWith({ ...base, status: 'all' });
    await user.click(screen.getByRole('button', { name: 'Приставной пандус' }));
    expect(onChange).toHaveBeenLastCalledWith({ ...base, status: 'green', portableRamp: true });
  });

  it('фильтр пандуса оставляет только места с приставным пандусом', () => {
    const p = (id: string, rampType: string) => ({ id, rampType, status: 'green', name: id, category: 'x', details: {} }) as never;
    const red = { ...(p('d', 'portable_available') as object), status: 'red' } as never;
    const out = applyPlaceFilters([p('a', 'portable_available'), p('b', 'none'), p('c', 'portable_on_request'), red], { ...base, portableRamp: true });
    expect(out.map((x: { id: string }) => x.id)).toEqual(['a', 'c']);
  });
});
