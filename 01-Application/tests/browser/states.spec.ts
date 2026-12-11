import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { german } from '../../src/localization/dictionaries/german';
import { russian } from '../../src/localization/dictionaries/russian';
import { signIn } from '../support/access-browser';

// F72: the eight shared states, shown through the explicit DEMO examples of the processing workspace.
async function examples(page: Page) {
  await page.goto('/processing');
  await page.getByRole('button', { name: german.demoEnable, exact: true }).click();
  await expect(page.getByTestId('demo-banner')).toBeVisible();
  await page.getByText(german.demoStateLabel, { exact: true }).click();
}
async function noContrastFailures(page: Page) {
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    expect(result.violations.map(v => theme + ' ' + v.id + ' ' + v.nodes.map(n => n.target.join(' ')).join(', '))).toEqual([]);
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
}

test.beforeEach(async ({ page }) => { await signIn(page, 'owner'); });

test('empty, loading, error, conflict, no access and queued states carry their role and text', async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await examples(page);
  const button = (name: string) => page.getByRole('button', { name, exact: true });

  await button(german.stateLoading).click();
  const loading = page.getByTestId('loading-state');
  await expect(loading).toHaveAttribute('aria-busy', 'true');
  // Placeholder blocks wait 300 ms, so a quick answer never flickers.
  const blocks = loading.locator('.state-skeleton');
  expect(await blocks.evaluate(element => getComputedStyle(element).visibility)).toBe('hidden');
  await expect(blocks).toHaveCSS('visibility', 'visible');

  await button(german.showConflictExample).click();
  const conflict = page.getByTestId('conflict-state');
  await expect(conflict).toHaveAttribute('role', 'alert');
  await expect(conflict).toContainText(german.stateConflictTitle);
  await expect(conflict).toContainText(german.stateConflictKeep);
  await expect(conflict).toContainText(german.stateConflictBy + ': ' + german.demoConflictBy);
  await expect(conflict.getByRole('button', { name: german.stateShowChanges, exact: true })).toBeVisible();
  await expect(conflict.getByRole('button', { name: german.stateRefresh, exact: true })).toBeVisible();
  await noContrastFailures(page);
  await conflict.screenshot({ path: info.outputPath('f72-conflict-de.png') });

  await button(german.showNoAccessExample).click();
  await expect(page.getByTestId('no-access-state')).toContainText(german.stateNoAccessHint);
  await button(german.showQueuedExample).click();
  const queued = page.getByTestId('queued-state');
  await expect(queued).toHaveAttribute('role', 'status');
  await expect(queued).toContainText(german.stateQueued);
  await expect(queued).toContainText(german.stateQueuedRetryAt);
  await button(german.showFirstRunExample).click();
  const first = page.getByTestId('empty-state');
  await expect(first.getByRole('listitem')).toHaveText([german.demoStepShift + german.demoStepDue, german.demoStepOrder, german.demoStepLot]);
  await noContrastFailures(page);

  await button(german.showErrorExample).click();
  await expect(page.getByTestId('error-state')).toHaveCSS('background-color', await page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--rs-os-color-warning-surface').trim()).then(hex => {
    const value = parseInt(hex.slice(1), 16); return `rgb(${value >> 16}, ${(value >> 8) & 255}, ${value & 255})`;
  }));

  await page.getByRole('banner').getByRole('button', { name: 'Русский', exact: true }).click();
  await page.getByRole('button', { name: russian.showConflictExample, exact: true }).click();
  await expect(page.getByTestId('conflict-state')).toContainText(russian.stateConflictBy + ': ' + russian.demoConflictBy);
  await page.getByTestId('conflict-state').screenshot({ path: info.outputPath('f72-conflict-ru.png') });
});

test('an irreversible action needs a reason, focuses cancel, and confirms with a toast that leaves by itself', async ({ page }, info) => {
  await examples(page);
  const open = page.getByRole('button', { name: german.showDangerExample, exact: true });
  await open.click();
  const dialog = page.getByRole('dialog', { name: german.demoDangerTitle, exact: true });
  await expect(dialog.getByRole('button', { name: german.cancel, exact: true }).last()).toBeFocused();
  const confirm = dialog.getByRole('button', { name: german.dangerConfirm, exact: true });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel(german.dangerReason).fill('   ');
  await expect(confirm).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();

  await open.click();
  // The dialog moves focus to Cancel one frame after opening; typing before that lands on the button (WebKit, verify 11.12).
  await expect(dialog.getByRole('button', { name: german.cancel, exact: true }).last()).toBeFocused();
  // Each opening starts with an empty reason.
  await expect(dialog.getByLabel(german.dangerReason)).toHaveValue('');
  await dialog.getByLabel(german.dangerReason).fill('TEST Grund');
  await expect(confirm).toBeEnabled();
  await noContrastFailures(page);
  await dialog.screenshot({ path: info.outputPath('f72-danger-de.png') });
  await confirm.click();
  const toast = page.getByTestId('toast');
  await expect(toast).toHaveText(german.demoDangerDone);
  await expect(page.locator('.toast-region')).toHaveAttribute('role', 'status');
  await expect(page.locator('.toast-region')).not.toContainText(german.demoDangerDone, { timeout: 4500 });
});
