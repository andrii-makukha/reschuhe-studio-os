import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, type TestInfo } from '@playwright/test';

// F57 step 1: the screen as it is now in the light theme, then the same state in the dark theme.
// Both must pass axe colour contrast; the page is returned to light (the only theme in use until F73).
export async function checkBothThemes(page: Page, info: TestInfo, name: string, target?: Locator) {
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    const shot = info.outputPath(`${name}-${theme}.png`);
    if (target) await target.screenshot({ path: shot, animations: 'disabled' });
    else await page.screenshot({ path: shot, fullPage: true, animations: 'disabled' });
    const result = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
    expect(result.violations.flatMap(v => v.nodes.map(n => theme + ' ' + n.target.join(' ') + ' ' + (n.any[0]?.message ?? '')))).toEqual([]);
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
}
