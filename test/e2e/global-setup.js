import { chromium, expect } from '@playwright/test';

const filePath = './LoginAuth.json';
const baseUrl = 'https://author-p133911-e1313554.adobeaemcloud.com/aem/start.html';
const emailId = process.env.AEM_userName;
const password = process.env.AEM_password;

const selectors = {
  iFrame: 'iframe[id*="exc-app-sandbox"]',
  continueButton : 'div[class*="EmailPage"] button[type="submit"]',
};

async function globalSetup() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  page.setDefaultNavigationTimeout(60000);
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Sign in with Adobe' }).click();
  await expect(page.getByText('Create an account').last()).toBeVisible();
  await page.getByLabel('Email address').fill(emailId);
  await page.locator(selectors.continueButton).click();
  try {
    await page.getByLabel('Password').first().fill(password);
  } catch (error) {
    const location = new URL(page.url());
    const text = await page.locator('body').innerText();
    const state = {
      location: `${location.origin}${location.pathname}`,
      passwordInputVisible: await page.getByLabel('Password').first().isVisible(),
      emailInputVisible: await page.getByLabel('Email address').isVisible(),
      accountChooser: /personal account|company or school account|select an account/i.test(text),
      verificationRequired: /verify your identity|verification code|security code|check your email/i.test(text),
      accountNotFound: /couldn't find|could not find|account.*not exist|invalid email/i.test(text),
      federatedLogin: /single sign-on|sign in to your organization/i.test(text),
      rateLimited: /too many attempts|try again later/i.test(text),
    };
    await browser.close();
    throw new Error(`AEM password step was not reached: ${JSON.stringify(state)}`, { cause: error });
  }
  const submitControls = await page.locator('button, input[type="submit"]').evaluateAll((elements) => elements
    .filter((element) => element.getClientRects().length > 0)
    .map((element) => {
      const name = (element.getAttribute('aria-label') || element.textContent || element.value || '').trim();
      return {
        tag: element.tagName,
        type: element.getAttribute('type'),
        name: /^(continue|sign in|log in|next|submit|back|cancel|show password|hide password)$/i.test(name) ? name : 'other',
        passwordForm: !!element.closest('form')?.querySelector('input[type="password"]'),
      };
    }));
  console.log(`AEM submit control structure: ${JSON.stringify(submitControls)}`);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();

  const frame = page.frameLocator(selectors.iFrame);
  await expect(frame.getByText('Navigation').first()).toBeVisible({ timeout: 45000 });
  await page.context().storageState({ path: filePath });
  await context.close();
  await browser.close();
}

export default globalSetup;

