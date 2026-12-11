import { expect } from '../../fixtures.js';

export class CanvasUtils {

  getSelectedComponentLocator(frame, component) {
    return frame.locator(`[role="row"][data-resource*="/${component}"][aria-selected="true"]`);
  }

  getComponentLocator(frame, component) {
    return frame.locator(`main [data-resource*="/${component}"]`);
  }

  async isComponentPresent(frame, component, timeout) {
    await expect(this.getComponentLocator(frame, component).first()).toBeVisible({ timeout });
  }

  async selectComponent(frame, component) {
    await this.getComponentLocator(frame, component).first().click();
  }

  async isComponentSelected(frame, component, timeout) {
    await expect(this.getSelectedComponentLocator(frame, component).first()).toBeVisible({ timeout });
  }

}
