import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PlaceSheet } from './PlaceSheet';
import type { PublicPlace } from '../services/places';

const place: PublicPlace = {
  id: 'p1',
  name: 'Аптека',
  category: 'health',
  lat: 43,
  lng: 41,
  status: 'green',
  stepsCount: 0,
  stepHeightCm: null,
  rampType: 'none',
  doorWidthCm: null,
  entranceNotes: null,
  toiletExists: 'unknown',
  toiletAccessible: 'unknown',
  parking: 'unknown',
  comment: null,
  osmTags: {},
  details: { schema_version: 1 },
  moderationStatus: 'published',
  source: 'public',
  createdBy: null,
  createdAt: '2026-11-30T00:00:00Z',
  updatedAt: '2026-11-30T00:00:00Z',
  facadePhotoUrl: 'https://example.test/facade.jpg',
  extraPhotoUrls: ['https://example.test/extra-1.jpg', 'https://example.test/extra-2.jpg'],
};

describe('PlaceSheet photos', () => {
  it('показывает фото 2–5 миниатюрами и открывает их на весь экран без кнопки «Убрать»', async () => {
    const user = userEvent.setup();
    render(<PlaceSheet open place={place} state="idle" onClose={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: 'Фото 3, открыть' }));
    const viewer = screen.getByRole('dialog', { name: 'Просмотр фото' });
    expect(viewer.textContent).toContain('3 из 3');
    expect(screen.queryByRole('button', { name: /убрать фото/i })).toBeNull();
  });
});
