// Контуры значков заведений для карты: берёт значки Lucide (ISC) из
// node_modules и пишет src/components/map/poiGlyphs.ts.
// Запуск: node scripts/make-poi-glyphs.mjs  (после правки poiKinds.ts).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const kinds = fs.readFileSync(path.join(root, 'src/components/map/poiKinds.ts'), 'utf8');
const table = kinds.slice(kinds.indexOf('POI_ICON_BY_KIND'), kinds.indexOf('};'));
const names = [...new Set([...table.matchAll(/:\s*'([a-z0-9-]+)'/g)].map((m) => m[1]))].sort();

const glyphs = {};
for (const name of names) {
  const file = path.join(root, 'node_modules/lucide-react/dist/esm/icons', `${name}.mjs`);
  if (!fs.existsSync(file)) throw new Error(`Нет значка Lucide: ${name}`);
  const source = fs.readFileSync(file, 'utf8');
  const match = source.match(/const __iconNode = (\[[\s\S]*?\]);\nconst /);
  if (!match) throw new Error(`Не разобран значок Lucide: ${name}`);
  const node = new Function(`return (${match[1]});`)();
  glyphs[name] = node.map(([tag, attrs]) => {
    const { key: _key, ...rest } = attrs;
    return [tag, rest];
  });
}

const body = `/**
 * Контуры значков заведений (Lucide, лицензия ISC), поле 24×24, обводка.
 * Файл пишет scripts/make-poi-glyphs.mjs, руками не править.
 */
export type GlyphShape = [tag: string, attrs: Record<string, string>];

export const POI_GLYPHS: Record<string, GlyphShape[]> = {
${Object.entries(glyphs).map(([name, shapes]) => `  '${name}': ${JSON.stringify(shapes)},`).join('\n')}
};
`;
fs.writeFileSync(path.join(root, 'src/components/map/poiGlyphs.ts'), body);
console.log(`${names.length} значков: ${names.join(', ')}`);
