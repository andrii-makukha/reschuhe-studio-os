import { globSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contrastRows } from '../../scripts/check-theme-contrast';

// F57 step 1: colours live only in src/app/theme.css; module stylesheets refer to theme tokens.
const colour = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|[:,(\s](white|black)\b(?!-)/;
// Printed labels and the PDF page preview stay white paper in both themes (owner decision 09.12.2026).
const paper = [/\.pu-print-sheet/, /html:has\(\.pu-print-sheet\)/, /\.invoice-preview canvas/];

describe('theme tokens', () => {
  it('keeps every text and graphics pair at or above its WCAG minimum in both themes', () => {
    const rows = contrastRows();
    expect(rows.length).toBeGreaterThan(100);
    expect(rows.filter(row => !row.pass)).toEqual([]);
  });
  it('leaves no literal colour in module stylesheets outside the theme file', () => {
    const offenders = globSync('src/**/*.css').filter(file => !file.endsWith('src/app/theme.css')).flatMap(file =>
      readFileSync(file, 'utf8').split('\n').map((line, index) => ({ file, line: index + 1, text: line.trim() }))
        .filter(({ text }) => colour.test(text.replace(/white-space/g, '')) && !paper.some(rule => rule.test(text))));
    expect(offenders).toEqual([]);
  });
});

// axe skips text over gradients, so the role of every text colour is also checked statically: a `color:` must lead,
// through module and local aliases, to a theme token meant for text, never to a surface, line or veil token.
const textTokens = new Set(['color-text', 'color-muted', 'color-ink', 'color-primary', 'color-primary-hover', 'color-primary-active', 'color-on-primary',
  'color-on-champagne', 'color-rail-text', 'color-rail-muted', 'color-success', 'color-warning', 'color-information', 'color-error', 'color-focus',
  'paper-text', 'paper', 'paper-accent']);
describe('text colour roles', () => {
  it('draws every text colour from a text token of the theme', () => {
    const sheets = globSync('src/**/*.css').map(file => ({ file, css: readFileSync(file, 'utf8') }));
    const alias = new Map<string, Set<string>>();
    for (const { css } of sheets) for (const m of css.matchAll(/(--[a-z0-9-]+)\s*:\s*var\((--[a-z0-9-]+)\)/g)) {
      if (!alias.has(m[1]!)) alias.set(m[1]!, new Set()); alias.get(m[1]!)!.add(m[2]!);
    }
    const resolve = (name: string, depth = 0): string[] => !alias.has(name) || depth > 6 ? [name] : [...alias.get(name)!].flatMap(next => resolve(next, depth + 1));
    const offenders = sheets.flatMap(({ file, css }) => [...css.matchAll(/(?<![-\w])color\s*:\s*([^;}]*)/g)].flatMap(m =>
      [...m[1]!.matchAll(/var\((--[a-z0-9-]+)/g)].flatMap(v => resolve(v[1]!))
        .filter(name => name.startsWith('--rs-os-') && /^--rs-os-(color|chart|scale|paper)/.test(name) && !textTokens.has(name.slice(8)))
        .map(name => `${file}: color → ${name}`)));
    expect([...new Set(offenders)]).toEqual([]);
  });
  it('writes the welcome scene label "RESCHUHE STUDIO" in ink, which keeps 4.5:1 across the whole scene gradient', () => {
    const atelier = readFileSync('src/atelier/atelier.css', 'utf8');
    expect(atelier.match(/\.atelier-edition\{[^}]*color:var\((--[a-z0-9-]+)\)/)?.[1]).toBe('--rs-os-color-ink');
    expect(contrastRows().filter(row => row.fg === 'color-ink' && row.bg === 'scale-1').every(row => row.pass)).toBe(true);
  });
});

describe('token references', () => {
  it('refers only to tokens that some stylesheet defines', () => {
    const sheets = globSync('src/**/*.css').map(file => readFileSync(file, 'utf8'));
    const code = globSync('src/**/*.{ts,tsx}').map(file => readFileSync(file, 'utf8'));
    const defined = new Set(sheets.flatMap(css => [...css.matchAll(/(--rs-os-[a-z0-9-]+)\s*:/g)].map(m => m[1]!)));
    defined.add('--rs-os-font-onest'); // set by next/font in src/app/layout.tsx
    const used = new Set([...sheets, ...code].flatMap(text => [...text.matchAll(/var\((--rs-os-[a-z0-9-]+)/g)].map(m => m[1]!)));
    expect([...used].filter(name => !defined.has(name)).sort()).toEqual([]);
  });
});

describe('theme "Wie macOS / Как в macOS" (F73)', () => {
  it('uses exactly the dark values while macOS is dark', () => {
    const css = readFileSync('src/app/theme.css', 'utf8');
    const body = (start: string) => { const from = css.indexOf(start) + start.length; return css.slice(from, css.indexOf('}', from)).split('\n').map(line => line.trim()).filter(Boolean); };
    expect(css).toContain('@media (prefers-color-scheme: dark) {\n  [data-theme="system"] {');
    expect(body('[data-theme="system"] {')).toEqual(body('[data-theme="dark"] {'));
  });
});
