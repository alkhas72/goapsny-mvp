import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { AssistantApiError, type askAssistantV1, type AssistantV1Response } from '../../services/assistantApi';
import { Companion, type CompanionHandle } from './Companion';

type Ask = typeof askAssistantV1;

const answer = (over: Partial<AssistantV1Response>): AssistantV1Response => ({
  v: 1,
  status: 'ok',
  say: '',
  proposals: [],
  notes: [],
  next: null,
  ...over,
});

function setup(ask: Ask, extra: { canLive?: boolean; onLive?: () => void; looking?: boolean } = {}) {
  const onAnswer = vi.fn();
  const ref = createRef<CompanionHandle>();
  render(
    <Companion
      ref={ref}
      form={{ name: 'Аптека', category: 'health' }}
      onAnswer={onAnswer}
      placeholder="Две ступени, дверь 90"
      ask={ask}
      {...extra}
    />,
  );
  return { onAnswer, ref };
}

describe('Companion: строка помощника', () => {
  afterEach(cleanup);

  it('слова человека уходят по шву v1 вместе с анкетой, предложения возвращаются в анкету', async () => {
    const user = userEvent.setup();
    const proposals = [
      { field: 'steps', value: 2, kind: 'fill' as const, source: 'message' as const },
      { field: 'door_width_cm', value: 90, kind: 'fill' as const, source: 'message' as const },
    ];
    const ask = vi.fn<Ask>().mockResolvedValue(answer({ say: 'Записал: 2 ступени, дверь 90 см.', proposals }));
    const { onAnswer } = setup(ask);

    await user.type(screen.getByLabelText('Помощник'), 'две ступени, дверь 90');
    await user.click(screen.getByRole('button', { name: 'Отправить' }));

    expect(await screen.findByText('Записал: 2 ступени, дверь 90 см.')).toBeTruthy();
    expect(ask).toHaveBeenCalledWith({
      app: 'map',
      event: 'message',
      message: 'две ступени, дверь 90',
      form: { name: 'Аптека', category: 'health' },
      history: [],
    });
    expect(onAnswer).toHaveBeenCalledWith(proposals, []);
    expect((screen.getByLabelText('Помощник') as HTMLInputElement).value).toBe('');
  });

  it('вопрос без полей анкету не трогает, разговор продолжается с историей', async () => {
    const user = userEvent.setup();
    const ask = vi
      .fn<Ask>()
      .mockResolvedValueOnce(answer({ status: 'unclear', say: 'Дверь меряют по проёму.' }))
      .mockResolvedValueOnce(
        answer({ proposals: [{ field: 'door_width_cm', value: 85, kind: 'fill', source: 'message' }] }),
      );
    const { onAnswer } = setup(ask);

    await user.type(screen.getByLabelText('Помощник'), 'как мерить дверь?{Enter}');
    expect(await screen.findByText('Дверь меряют по проёму.')).toBeTruthy();
    expect(onAnswer).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText('Помощник'), '85{Enter}');
    // Помощник заполнил поле и промолчал: человек всё равно видит, что записано.
    expect(await screen.findByText('Записал.')).toBeTruthy();
    expect(ask.mock.calls[1][0]).toMatchObject({
      message: '85',
      history: [
        { role: 'user', text: 'как мерить дверь?' },
        { role: 'assistant', text: 'Дверь меряют по проёму.' },
      ],
    });
    expect(onAnswer).toHaveBeenCalledTimes(1);
  });

  it('замечание вне полей доходит до анкеты', async () => {
    const user = userEvent.setup();
    const ask = vi.fn<Ask>().mockResolvedValue(answer({ status: 'unclear', say: 'Записал замечание.', notes: ['справа труба у порога'] }));
    const { onAnswer } = setup(ask);

    await user.type(screen.getByLabelText('Помощник'), 'справа труба у порога{Enter}');
    await screen.findByText('Записал замечание.');
    expect(onAnswer).toHaveBeenCalledWith([], ['справа труба у порога']);
  });

  it('помощник сам говорит, что увидел на снимке, и помнит свои слова', async () => {
    const user = userEvent.setup();
    const ask = vi.fn<Ask>().mockResolvedValue(answer({ status: 'unclear', say: 'По краю ступени.' }));
    const { ref } = setup(ask);

    act(() => ref.current!.say('Вижу две ступени около 15 см.'));
    expect(screen.getByRole('status').textContent).toContain('Вижу две ступени около 15 см.');

    await user.type(screen.getByLabelText('Помощник'), 'а где мерить?{Enter}');
    await screen.findByText('По краю ступени.');
    expect(ask.mock.calls[0][0].history).toEqual([{ role: 'assistant', text: 'Вижу две ступени около 15 см.' }]);
  });

  it('пока помощник смотрит снимок, строка говорит об этом', () => {
    setup(vi.fn<Ask>(), { looking: true });
    expect(screen.getByRole('status').textContent).toContain('Смотрю снимок…');
  });

  it('отказ сервиса назван словами', async () => {
    const user = userEvent.setup();
    setup(vi.fn<Ask>().mockRejectedValue(new AssistantApiError('assistant_off')));

    await user.type(screen.getByLabelText('Помощник'), 'привет{Enter}');
    expect((await screen.findByRole('alert')).textContent).toBeTruthy();
  });

  it('разговор с камерой открывается этой же строкой и только у тех, кому он доступен', async () => {
    const user = userEvent.setup();
    const onLive = vi.fn();
    setup(vi.fn<Ask>(), { canLive: true, onLive });
    await user.click(screen.getByRole('button', { name: 'Камера и голос' }));
    expect(onLive).toHaveBeenCalledTimes(1);

    cleanup();
    setup(vi.fn<Ask>());
    expect(screen.queryByRole('button', { name: 'Камера и голос' })).toBeNull();
  });
});
