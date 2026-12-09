// F57 step 1: contrast of every theme pair "text/background" (WCAG 1.4.3, 4.5:1) and "graphics/background"
// (WCAG 1.4.11, 3:1) in both themes, read from src/app/theme.css. Usage: npx tsx scripts/check-theme-contrast.ts [--markdown]
import { readFileSync } from 'node:fs';
import path from 'node:path';

type Theme = 'light' | 'dark';
const css = readFileSync(path.join(import.meta.dirname, '../src/app/theme.css'), 'utf8');
function block(selector: string) {
  const start = css.indexOf(selector + ' {');
  if (start < 0) throw new Error('Missing ' + selector);
  const body = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries([...body.matchAll(/--rs-os-([a-z0-9-]+):\s*(#[0-9a-f]{6})\b/g)].map(m => [m[1]!, m[2]!]));
}
const themes: Record<Theme, Record<string, string>> = { light: block(':root, [data-theme="light"]'), dark: block('[data-theme="dark"]') };

function luminance(hex: string) {
  const channel = (i: number) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}
export function ratio(a: string, b: string) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

const surfaces = ['color-background', 'color-surface', 'color-surface-raised', 'color-subtle', 'color-selected'];
// [foreground, backgrounds, minimum, kind]
const pairs: [string, string[], number, 'text' | 'graphics'][] = [
  ['color-text', surfaces, 4.5, 'text'], ['color-muted', surfaces, 4.5, 'text'], ['color-ink', surfaces, 4.5, 'text'],
  ['color-primary', ['color-background', 'color-surface', 'color-surface-raised'], 4.5, 'text'],
  ['color-on-primary', ['color-primary', 'color-primary-hover', 'color-primary-active'], 4.5, 'text'],
  ['color-on-champagne', ['color-champagne'], 4.5, 'text'],
  // champagne-strong is a fill under text only; on it the text is on-champagne (tx is light in the dark theme).
  ['color-on-champagne', ['color-champagne-strong'], 4.5, 'text'],
  ['color-rail-text', ['color-rail'], 4.5, 'text'], ['color-rail-muted', ['color-rail'], 4.5, 'text'],
  // The welcome scene: its small label "RESCHUHE STUDIO" crosses every stop of the scene gradient (F58, owner remark).
  ['color-ink', ['scale-1', 'color-success-surface'], 4.5, 'text'],
  ['color-success', ['color-success-surface', 'color-surface'], 4.5, 'text'], ['color-warning', ['color-warning-surface', 'color-surface'], 4.5, 'text'],
  ['color-information', ['color-information-surface', 'color-surface'], 4.5, 'text'], ['color-error', ['color-error-surface', 'color-surface'], 4.5, 'text'],
  ...(['chart-1', 'chart-2', 'chart-3', 'chart-4', 'scale-4', 'color-focus', 'color-control-edge', 'color-success', 'color-warning', 'color-information', 'color-error']
    .map(name => [name, ['color-background', 'color-surface', 'color-surface-raised'], 3, 'graphics'] as [string, string[], number, 'graphics'])),
  // Inside the rail the focus ring and the current item are champagne.
  ['color-champagne', ['color-rail'], 3, 'graphics'],
];

export function contrastRows() {
  const seen = new Set<string>();
  return pairs.flatMap(([fg, backgrounds, minimum, kind]) => backgrounds.flatMap(bg => {
    const key = fg + '/' + bg; if (seen.has(key)) return []; seen.add(key);
    return (['light', 'dark'] as const).map(theme => {
      const value = ratio(themes[theme][fg]!, themes[theme][bg]!);
      return { theme, kind, fg, bg, minimum, ratio: Math.round(value * 100) / 100, pass: value >= minimum };
    });
  }));
}

if (process.argv[1] && import.meta.filename === path.resolve(process.argv[1])) {
  const rows = contrastRows(), failed = rows.filter(r => !r.pass);
  if (process.argv.includes('--markdown')) {
    console.log('| Тема | Вид | Цвет | Фон | Контраст | Нужно | Итог |\n|---|---|---|---|---|---|---|');
    for (const r of rows) console.log(`| ${r.theme} | ${r.kind === 'text' ? 'текст' : 'графика'} | \`${r.fg}\` | \`${r.bg}\` | ${r.ratio.toFixed(2)}:1 | ${r.minimum}:1 | ${r.pass ? 'PASS' : '**FAIL**'} |`);
  } else for (const r of failed) console.log(`FAIL ${r.theme} ${r.kind} ${r.fg} on ${r.bg}: ${r.ratio}:1 < ${r.minimum}:1`);
  console.log(`${rows.length} pairs, ${failed.length} below minimum`);
  process.exitCode = failed.length ? 1 : 0;
}
