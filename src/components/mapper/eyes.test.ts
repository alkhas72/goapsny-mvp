import { describe, expect, it, vi } from 'vitest';
import { cloudEyes, draftFromProposals, toiletFromProposals } from './eyes';

vi.mock('../../utils/photo', () => ({
  shrinkToBase64: vi.fn(async () => 'BASE64'),
}));

const photo = new File(['jpeg'], 'entrance.jpg', { type: 'image/jpeg' });

function server(body: unknown, status = 200) {
  return vi.fn(async () => ({ ok: status < 400, status, json: async () => body })) as unknown as typeof fetch;
}

const fill = (field: string, value: string | number) => ({ field, value, kind: 'fill', source: 'photo' });

describe('глаза помощника (шов v1)', () => {
  it('шлёт уменьшенное фото входа по шву v1 и отдаёт факты входа со словами помощника', async () => {
    const fetchImpl = server({
      v: 1,
      status: 'ok',
      say: 'Вижу одну ступень около 12 см.',
      proposals: [fill('steps', 1), fill('step_height_cm', 12), fill('door_width_cm', 85), fill('ramp', 'lift')],
      notes: ['справа труба у порога'],
      next: null,
    });
    const eyes = cloudEyes({ getToken: async () => 'jwt', fetchImpl });
    expect(await eyes.look(photo)).toEqual({
      stepsVisible: 1,
      ramp: 'lift',
      stepHeightCm: 12,
      doorWidthCm: 85,
      say: 'Вижу одну ступень около 12 см.',
      notEntrance: false,
      notes: ['справа труба у порога'],
    });
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe('/api/assistant');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer jwt' });
    expect(JSON.parse(init.body)).toEqual({ v: 1, app: 'map', event: 'photo', photoKind: 'entrance', photo: 'BASE64' });
  });

  it('по снимку помощник не называет место: название и категория из ответа не берутся', async () => {
    const fetchImpl = server({
      v: 1,
      status: 'ok',
      say: 'Вижу вход.',
      proposals: [fill('name', 'Кафе'), fill('category', 'food'), fill('subtype', 'Кафе'), fill('steps', 0)],
      notes: [],
      next: null,
    });
    const draft = await cloudEyes({ getToken: async () => 'jwt', fetchImpl }).look(photo);
    expect(draft).not.toHaveProperty('name');
    expect(draft).not.toHaveProperty('category');
    expect(draft.stepsVisible).toBe(0);
  });

  it('на снимке не вход: поля пусты, помощник просит снять вход', async () => {
    const fetchImpl = server({
      v: 1,
      status: 'not_entrance',
      say: 'На снимке не видно входа.',
      proposals: [fill('steps', 3)],
      notes: [],
      next: null,
    });
    expect(await cloudEyes({ getToken: async () => 'jwt', fetchImpl }).look(photo)).toMatchObject({
      stepsVisible: null,
      ramp: null,
      say: 'На снимке не видно входа.',
      notEntrance: true,
    });
  });

  it('без входа на сервер не ходит', async () => {
    const fetchImpl = server({});
    await expect(cloudEyes({ getToken: async () => null, fetchImpl }).look(photo)).rejects.toMatchObject({
      code: 'auth_required',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('помощник не подключён: отказ с причиной, а не выдуманные поля', async () => {
    const fetchImpl = server({ error: 'assistant_not_configured' }, 503);
    await expect(cloudEyes({ getToken: async () => 'jwt', fetchImpl }).look(photo)).rejects.toMatchObject({
      code: 'assistant_not_configured',
    });
  });

  it('фото туалета: описание, доступность и раковина; пустой ответ превращается в null', async () => {
    const fetchImpl = server({
      v: 1,
      status: 'ok',
      say: 'Описал.',
      proposals: [fill('toilet_note', '  Поручней нет.  '), fill('toilet_accessible', 'partial'), fill('hand_wash', 'yes')],
      notes: [],
      next: null,
    });
    const eyes = cloudEyes({ getToken: async () => 'jwt', fetchImpl });
    expect(await eyes.describeToilet!(photo)).toEqual({ note: 'Поручней нет.', accessible: 'partial', handWash: 'yes' });
    const body = JSON.parse((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1].body);
    expect(body).toMatchObject({ v: 1, app: 'map', event: 'photo', photoKind: 'toilet' });

    const silent = cloudEyes({
      getToken: async () => 'jwt',
      fetchImpl: server({ v: 1, status: 'unclear', say: 'Не разобрать.', proposals: [], notes: [], next: null }),
    });
    expect(await silent.describeToilet!(photo)).toBeNull();
  });

  it('предложения сервера проверяются ещё раз', () => {
    expect(
      draftFromProposals([
        fill('steps', 2.5),
        fill('step_height_cm', 300),
        fill('door_width_cm', 5),
        fill('ramp', 'x'),
      ] as never),
    ).toEqual({ stepsVisible: null, ramp: null, stepHeightCm: null, doorWidthCm: null });
    // Без ступеней высоты ступени нет.
    expect(draftFromProposals([fill('steps', 0), fill('step_height_cm', 12)] as never).stepHeightCm).toBeNull();
    expect(toiletFromProposals([fill('toilet_accessible', 'maybe')] as never)).toBeNull();
  });
});
