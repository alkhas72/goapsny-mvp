import { describe, expect, it } from 'vitest';
import { locationHelp } from './locationHelp';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/130 Mobile Safari/537.36';
const denied = { code: 1 };

describe('locationHelp', () => {
  it('на iPhone в Safari ведёт в Службы геолокации и в настройки сайта', () => {
    const help = locationHelp(denied, { userAgent: IPHONE, inTelegram: false });
    expect(help.steps.join(' ')).toContain('Сайты Safari');
    expect(help.steps.join(' ')).toContain('«аА»');
  });

  it('в Telegram на iPhone ведёт в разрешение для Telegram', () => {
    const help = locationHelp(denied, { userAgent: IPHONE, inTelegram: true });
    expect(help.steps[0]).toContain('Telegram');
  });

  it('на Android в Chrome ведёт в настройки сайтов', () => {
    const help = locationHelp(denied, { userAgent: ANDROID, inTelegram: false });
    expect(help.steps.join(' ')).toContain('Геоданные');
  });

  it('без отказа (тайм-аут) говорит, что место не определилось', () => {
    const help = locationHelp(new Error('Geolocation timed out'), { userAgent: IPHONE, inTelegram: false });
    expect(help.title).toBe('Не удалось определить место');
  });
});
