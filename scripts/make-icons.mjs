// Значки приложения из фирменного знака (BrandMark.tsx): вкладка браузера,
// экран «Домой» на iPhone, установка на Android.
// Запуск: node scripts/make-icons.mjs  (нужен браузер Playwright; свой задаётся CHROMIUM_PATH).
// Правится здесь: фон, цвет фигуры, доля фигуры в поле. Файлы в public/
// руками не трогать, их пишет этот скрипт.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mark = fs.readFileSync(path.join(root, 'src/components/BrandMark.tsx'), 'utf8');
const contour = mark.match(/<path d="([^"]+)"/)?.[1];
if (!contour) throw new Error('Контур знака не найден в BrandMark.tsx');

// Рамка фигуры в координатах BrandMark (viewBox="58 48.1 188.4 210.8").
const FIGURE = { left: 58, top: 48.1, width: 188.4, height: 210.8, flipAt: 291 };
// Настроение «шалфей» живого интерфейса и пурпур приставного пандуса.
const BACKGROUND = ['#cfe8d8', '#9fcdb0', '#6aa582'];
const INK = '#18231c';
const RAMP = '#7a5af8';
// Доля фигуры в высоте поля: значок на Android обрезают кругом в 80% поля.
const FIGURE_SHARE = 0.58;

/** Значок: поле во весь квадрат (углы скругляет система), `radius` только для вкладки. */
function iconSvg(size, radius = 0) {
  const scale = (size * FIGURE_SHARE) / FIGURE.height;
  const width = FIGURE.width * scale;
  const height = FIGURE.height * scale;
  const left = (size - width) / 2 + size * 0.012;
  const top = (size - height) / 2;
  const n = (value) => Number(value.toFixed(3));
  const stops = BACKGROUND.map(
    (color, i) => `<stop offset="${i / (BACKGROUND.length - 1)}" stop-color="${color}"/>`,
  ).join('');
  // Точка стоит в колесе, как в логотипе на карте: 32% ширины, 71,7% высоты фигуры.
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" role="img" aria-label="GoApsny">
  <defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">${stops}</linearGradient></defs>
  <rect width="${size}" height="${size}" rx="${radius}" fill="url(#bg)"/>
  <path fill="${INK}" transform="translate(${n(left - FIGURE.left * scale)} ${n(top + (FIGURE.flipAt - FIGURE.top) * scale)}) scale(${Number((scale * 0.1).toFixed(5))} ${Number((-scale * 0.1).toFixed(5))})" d="${contour}"/>
  <circle cx="${n(left + width * 0.32)}" cy="${n(top + height * 0.717)}" r="${n((height * 0.21) / 2)}" fill="${RAMP}"/>
</svg>
`;
}

const out = (file) => path.join(root, 'public', file);
fs.writeFileSync(out('favicon.svg'), iconSvg(64, 14));
fs.writeFileSync(out('icons/icon.svg'), iconSvg(512));

// Свой браузер задаётся переменной CHROMIUM_PATH (нужна, когда версия Playwright
// в проекте не совпадает с установленным браузером).
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const page = await browser.newPage();
for (const [file, size] of [
  ['apple-touch-icon.png', 180],
  ['icons/icon-192.png', 192],
  ['icons/icon-512.png', 512],
]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<body style="margin:0">${iconSvg(size).replace('<svg ', `<svg width="${size}" height="${size}" `)}</body>`);
  await page.screenshot({ path: out(file) });
}
await browser.close();
