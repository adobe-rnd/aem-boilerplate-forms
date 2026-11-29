import { expect, test } from '../../fixtures.js';
import { UniversalEditorBase } from '../../main/page/universalEditorBasePage.js';
import { ComponentUtils } from '../../main/utils/componentUtils.js';

const universalEditorBase = new UniversalEditorBase();
const componentUtils = new ComponentUtils();
const { selectors } = universalEditorBase;
const fieldPath = 'content/root/section/form';
const componentName = 'Email Input';
const component = 'emailinput';
const randomValues = Date.now();

test.describe('Component properties validation in UE', () => {
  const testURL = 'https://author-p133911-e1313554.adobeaemcloud.com/ui#/@formsinternal01/aem/universal-editor/canvas/author-p133911-e1313554.adobeaemcloud.com/content/aem-boilerplate-forms-xwalk-collaterals/componentPropertyValidation.html';

  test('Component title validation in UE @chromium-only', async ({ page }) => {
    await page.goto(testURL, { waitUntil: 'load' });

    const frame = page.frameLocator(selectors.iFrame);
    const iframeEditor = frame.frameLocator(selectors.iFrameEditor);
    const componentPathInUE = iframeEditor.locator(`${selectors.componentPath}${component}"]`);
    const componentTitlePathInUE = componentPathInUE.filter('input');


    await expect(frame.locator(selectors.propertyPagePath)).toBeVisible();
    if (!await componentPathInUE.isVisible({ timeout: 20000 })) {
      await page.reload();
      await expect(componentPathInUE).toBeVisible({ timeout: 20000 });
    }
    await componentUtils.verifyAndClickContentTree(frame);
    const componentPathInContentTree = frame.locator(`[role="row"][data-resource$="${fieldPath}/${component}"]`).first();
    await universalEditorBase.expandContentTreeField(page, frame, fieldPath);
    await expect(componentPathInContentTree).toBeVisible();
    await componentPathInContentTree.scrollIntoViewIfNeeded();
    await componentPathInContentTree.click({ force: true });
    await expect(componentPathInContentTree).toHaveAttribute('aria-selected', 'true');
    await frame.locator(selectors.propertyPagePath).click();

    // Ensure property field is visible, reload if not
    const isPropertyVisible = frame.getByRole('tablist').last();
    if (!await isPropertyVisible.isVisible({ timeout: 6000 })) {
      await page.reload();
      await expect(isPropertyVisible).toBeVisible({ timeout: 10000 });
    }

    // Fill and validate the component title
    const titleLocator = frame.getByRole('textbox', { name: 'Title', exact: true });
    const componentTitle = `${componentName}-${randomValues}`;
    await titleLocator.fill(componentTitle);
    await titleLocator.blur();
    await expect(componentTitlePathInUE).toHaveText(componentTitle, { timeout: 5000 });
  });
});
