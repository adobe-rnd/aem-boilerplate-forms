import { expect } from '../../fixtures.js';

export class ComponentUtils {
  selectors = {
    deleteButton: 'button[aria-label="Delete"]',
    searchLocator: 'input[placeholder="Search component"][type="search"]'
  };

  async addComponent(frame, componentName) {
    await expect(frame.locator(this.selectors.searchLocator)).toBeVisible();
    await frame.locator(this.selectors.searchLocator).fill(componentName);
    await frame.locator(this.selectors.searchLocator).press('Enter');
    await expect(frame.getByLabel(componentName)).toBeVisible();
    await frame.getByLabel(componentName).click();
  }

  async deleteComponent(frame) {
    await frame.locator(this.selectors.deleteButton).click();
    await expect(frame.getByText("The selected component will be permanently deleted.")).toBeVisible();
    await frame.getByText("OK").click();
  }
  async verifyAndClickContentTree(frame) {
    const toggleButton = frame.getByRole('button', { name: 'Content tree', exact: true });
    const contentTree = frame.getByRole('treegrid', { name: 'Content tree', exact: true });
    await expect(toggleButton).toBeVisible({ timeout: 10000 });
    if (!await contentTree.isVisible()) {
      await toggleButton.click();
    }
    await expect(contentTree).toBeVisible({ timeout: 10000 });
  }
}
