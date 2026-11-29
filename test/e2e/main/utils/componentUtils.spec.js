import { test, expect } from '@playwright/test';
import { ComponentUtils } from './componentUtils.js';

const componentUtils = new ComponentUtils();

test.beforeEach(async ({ page }) => {
  await page.setContent(`
    <div role="treegrid" aria-label="Content tree" hidden>
      <div role="row">Form</div>
    </div>
    <button aria-label="Content tree" onclick="
      const tree = document.querySelector('[role=treegrid]');
      tree.hidden = !tree.hidden;
    ">Toggle</button>
  `);
});

test('opens the content tree when its hidden panel precedes the toolbar button', async ({ page }) => {
  await componentUtils.verifyAndClickContentTree(page);
  await expect(page.getByRole('treegrid', { name: 'Content tree' })).toBeVisible();
});

test('leaves an already-open content tree open', async ({ page }) => {
  await page.getByRole('button', { name: 'Content tree' }).click();
  await componentUtils.verifyAndClickContentTree(page);
  await expect(page.getByRole('treegrid', { name: 'Content tree' })).toBeVisible();
});
