/* eslint-env mocha, node */
import assert from 'assert';
import sinon from 'sinon';
import jsdom from 'jsdom';
import path from 'path';
import fs from 'fs';
import GoogleReCaptcha from '../../blocks/form/integrations/recaptcha.js';

const siteKey = 'test-site-key';
const testToken = 'token123';
const CAPTCHA_ID = 'captcha';
const CAPTCHA_RESOURCE_TYPE = 'core/fd/components/form/recaptcha/v1/recaptcha';

const configv3 = {
  siteKey,
  uri: 'https://www.recaptcha.net/recaptcha/api.js?render=',
};
const configEnterprise = {
  siteKey,
  uri: 'https://www.recaptcha.net/recaptcha/enterprise.js',
  version: 'enterprise',
};
const configNull = {
  siteKey: null,
  uri: 'https://www.google.com/recaptcha/api.js',
};

let form;

describe('Google recaptcha Integeration', () => {
  beforeEach(() => {
    global.window.grecaptcha = {
      ready: (callback) => {
        callback();
      },
      enterprise: {
        ready: (callback) => {
          callback();
        },
        execute: (key, options) => {
          if (key === siteKey && options.action === 'submit_site123_cap123') {
            return Promise.resolve(testToken);
          }
          return Promise.resolve(null);
        },
      },
      execute: (key, options) => {
        if (key === siteKey && options.action === 'submit') {
          return Promise.resolve(testToken);
        }
        return Promise.resolve(null);
      },
    };
    // Mock the IntersectionObserver
    global.IntersectionObserver = sinon.stub().returns({
      observe: sinon.spy(),
      disconnect: sinon.spy(),
    });

    // Mock the form and button
    const { JSDOM } = jsdom;
    const dom = new JSDOM('<!DOCTYPE html><form><button type="submit"></button></form>');
    form = dom.window.document.querySelector('form');
    dom.window.grecaptcha = global.grecaptcha;
  });

  it('should load the captcha when the submit button is intersecting', () => {
    const recaptcha = new GoogleReCaptcha(configv3, 123, 'cap123', 'site123');
    recaptcha.loadCaptcha(form);

    // Simulate the IntersectionObserver callback
    const callback = global.IntersectionObserver.getCall(0).args[0];
    callback([{ isIntersecting: true }]);

    const script = document.head.querySelector('script');
    assert.equal(script.src, `https://www.google.com/recaptcha/api.js?render=${siteKey}`, 'Expected the script to be loaded');
  });

  it('should load the captcha when the submit button is intersecting for enterprise', () => {
    const recaptcha = new GoogleReCaptcha(configEnterprise, 123, 'cap123', 'site123');
    document.head.querySelector('script')?.remove();
    recaptcha.loadCaptcha(form);

    // Simulate the IntersectionObserver callback
    const callback = global.IntersectionObserver.getCall(0).args[0];
    callback([{ isIntersecting: true }]);

    const script = document.head.querySelector('script');
    assert.equal(script.src, `${configEnterprise.uri}?render=${configEnterprise.siteKey}`, 'Expected the script to be loaded');
  });

  it('getToken should return null if siteKey is not set', async () => {
    const recaptcha = new GoogleReCaptcha(configNull, 123, 'cap123', 'site123');
    const token = await recaptcha.getToken();
    assert.equal(token, null, 'Expected token to be null');
  });

  it('getToken should return token for v3', async () => {
    const recaptcha = new GoogleReCaptcha(configv3, 123, 'cap123', 'site123');
    const token = await recaptcha.getToken();
    assert.equal(token, testToken, 'Expected token to be not null');
  });

  it('getToken should return token for enterprise', async () => {
    const recaptcha = new GoogleReCaptcha(configEnterprise, 123, 'cap123', 'site123');
    const token = await recaptcha.getToken();
    assert.equal(token, testToken, 'Expected token to be not null');
  });
});

/**
 * The captcha component is authored as a required field, so that the required constraint in the
 * form runtime rejects a submission that carries no captcha token.
 */
describe('Captcha required constraint', () => {
  function readJson(filePath) {
    return JSON.parse(fs.readFileSync(path.resolve(filePath), 'utf8'));
  }

  function assertCaptchaTemplate(definition) {
    assert.ok(definition, `captcha definition with id "${CAPTCHA_ID}" is missing`);
    const { page } = definition.plugins.xwalk;
    assert.strictEqual(page.resourceType, CAPTCHA_RESOURCE_TYPE);
    assert.strictEqual(page.template.fieldType, CAPTCHA_ID);
    assert.strictEqual(
      page.template.required,
      true,
      'captcha template must set required=true, otherwise the captcha is not validated on submit',
    );
    assert.strictEqual(page.template.recaptchaSize, 'invisible');
  }

  it('marks the captcha as required in the component definition model', () => {
    const model = readJson('blocks/form/models/form-components/_recaptcha.json');
    const definition = model.definitions.find((def) => def.id === CAPTCHA_ID);
    assertCaptchaTemplate(definition);
  });

  describe('Classic reCAPTCHA v2 Invisible', () => {
    let originalWindow;
    let originalDocument;
    let originalObserver;
    let sandbox;
    let api;
    let callbacks;
    let config;
    let sequence = 0;
    let instances;
    const flush = () => new Promise((resolve) => { setImmediate(resolve); });

    function createCaptcha() {
      const htmlForm = document.createElement('form');
      htmlForm.innerHTML = '<div data-captcha-widget></div><button type="submit">Submit</button>';
      document.body.append(htmlForm);
      const instance = new GoogleReCaptcha(config, 'captcha', 'captcha', 'form');
      instance.loadCaptcha(htmlForm);
      instances.push(instance);
      return instance;
    }

    beforeEach(() => {
      sandbox = sinon.createSandbox();
      originalWindow = global.window;
      originalDocument = global.document;
      originalObserver = global.IntersectionObserver;
      global.IntersectionObserver = sandbox.stub().returns({
        observe: sandbox.spy(), disconnect: sandbox.spy(),
      });
      const dom = new jsdom.JSDOM('<!DOCTYPE html>', { url: 'https://example.test/' });
      global.window = dom.window;
      global.document = dom.window.document;
      sequence += 1;
      config = { siteKey, version: 'v2', uri: `https://www.recaptcha.net/recaptcha/api.js?hl=fr&case=${sequence}` };
      callbacks = [];
      instances = [];
      const responses = [];
      api = {
        ready: (callback) => callback(),
        render: sandbox.spy((container, options) => {
          container.innerHTML = '<div class="grecaptcha-badge"></div>';
          const id = callbacks.length;
          callbacks.push({
            ...options,
            callback: (token) => {
              responses[id] = token;
              options.callback(token);
            },
          });
          return id;
        }),
        execute: sandbox.stub(),
        getResponse: (id) => responses[id] || '',
        reset: sandbox.spy((id) => { responses[id] = ''; }),
      };
    });

    afterEach(() => {
      instances.forEach((instance) => instance.dispose());
      sandbox.restore();
      global.window = originalWindow;
      global.document = originalDocument;
      global.IntersectionObserver = originalObserver;
    });

    it('should initialize on immediate submit, await readiness and execute widget zero', async () => {
      const instance = createCaptcha();
      const token = instance.getToken();
      const script = document.querySelector('script');
      const url = new URL(script.src);
      assert.equal(url.searchParams.get('render'), 'explicit');
      assert.equal(url.searchParams.get('hl'), 'fr');
      let ready;
      api.ready = (callback) => { ready = callback; };
      window.grecaptcha = api;
      script.dispatchEvent(new window.Event('load'));
      await flush();
      assert.equal(api.render.callCount, 0);
      ready();
      await flush();
      assert.equal(callbacks[0].size, 'invisible');
      assert.equal(api.execute.firstCall.args[0], 0);
      callbacks[0].callback(testToken);
      assert.equal(await token, testToken);
    });

    it('should share one script across forms and isolate widget callbacks', async () => {
      const first = createCaptcha();
      const second = createCaptcha();
      const tokens = [first.getToken(), second.getToken()];
      assert.equal(document.querySelectorAll('script').length, 1);
      window.grecaptcha = api;
      document.querySelector('script').dispatchEvent(new window.Event('load'));
      await flush();
      assert.notEqual(api.render.firstCall.args[0], api.render.secondCall.args[0]);
      callbacks[1].callback('second');
      callbacks[0].callback('first');
      assert.deepEqual(await Promise.all(tokens), ['first', 'second']);
      assert.deepEqual(api.execute.args, [[0], [1]]);
    });

    it('should render the Invisible widget before submission without executing a challenge', async () => {
      const instance = createCaptcha();
      const script = document.querySelector('script');
      assert.equal(new URL(script.src).searchParams.get('render'), 'explicit');
      window.grecaptcha = api;
      script.onload();
      await flush();
      assert.equal(api.render.callCount, 1);
      assert.equal(instance.widgetId, 0);
      assert.equal(callbacks[0].size, 'invisible');
      assert.equal(api.execute.callCount, 0);
      assert.equal(document.querySelectorAll('.grecaptcha-badge').length, 1);
      const host = api.render.firstCall.args[0];
      instance.reset();
      assert.equal(instance.form.querySelector('[data-captcha-widget]').firstChild, host);
      const token = instance.getToken();
      await flush();
      assert.equal(api.render.callCount, 1);
      callbacks[0].callback(testToken);
      assert.equal(await token, testToken);
      instance.reset();
      assert.equal(document.querySelectorAll('.grecaptcha-badge').length, 1);
      instance.dispose();
      assert.equal(document.querySelectorAll('.grecaptcha-badge').length, 0);
    });

    it('should retry rendering after initialization fails without executing early', async () => {
      window.grecaptcha = api;
      const { render } = api;
      api.render = sandbox.stub();
      api.render.onFirstCall().throws(new Error('render failed'));
      api.render.onSecondCall().callsFake(render);
      const instance = createCaptcha();
      instance.onLoadError = sandbox.spy();
      await assert.rejects(instance.getToken(), /render failed/);
      assert.equal(instance.onLoadError.callCount, 1);
      assert.equal(api.execute.callCount, 0);
      const token = instance.getToken();
      await flush();
      assert.equal(api.execute.firstCall.args[0], 0);
      callbacks[0].callback(testToken);
      assert.equal(await token, testToken);
      assert.equal(api.render.callCount, 2);
    });

    it('should reuse a classic script already loading on the page', async () => {
      const script = document.createElement('script');
      script.src = 'https://www.recaptcha.net/recaptcha/api.js?render=explicit';
      document.head.append(script);
      const instance = createCaptcha();
      const token = instance.getToken();
      assert.equal(document.scripts.length, 1);
      window.grecaptcha = api;
      script.dispatchEvent(new window.Event('load'));
      await flush();
      callbacks[0].callback(testToken);
      assert.equal(await token, testToken);
    });

    it('should retry after a script error without leaving a failed script behind', async () => {
      const instance = createCaptcha();
      const token = instance.getToken();
      document.querySelector('script').dispatchEvent(new window.Event('error'));
      await assert.rejects(token, /Failed to load/);
      assert.equal(document.querySelector('script'), null);
      const retry = instance.getToken();
      window.grecaptcha = api;
      document.querySelector('script').dispatchEvent(new window.Event('load'));
      await flush();
      callbacks[0].callback(testToken);
      assert.equal(await retry, testToken);
    });

    it('should reject readiness timeout rather than leave submit pending', async () => {
      const clock = sandbox.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      window.grecaptcha = { ...api, ready: () => {} };
      const instance = createCaptcha();
      const rejection = assert.rejects(instance.getToken(), /timed out/);
      await clock.tickAsync(15000);
      await rejection;
    });

    it('should wait for a callback until reset and ignore the cancelled widget on retry', async () => {
      const clock = sandbox.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      window.grecaptcha = api;
      const instance = createCaptcha();
      const token = instance.getToken();
      let settled = false;
      token.then(() => { settled = true; }, () => { settled = true; });
      await clock.tickAsync(180000);
      assert.equal(settled, false);
      assert.equal(api.execute.callCount, 1);
      const rejection = assert.rejects(token, /cancelled/);
      instance.reset();
      await rejection;
      const retry = instance.getToken();
      await clock.tickAsync(0);
      api.render.firstCall.args[1].callback('late-token');
      callbacks[0].callback('fresh-token');
      assert.equal(await retry, 'fresh-token');
      assert.equal(api.render.callCount, 1);
      assert.equal(api.reset.firstCall.args[0], 0);
      assert.equal(clock.countTimers(), 0);
    });

    ['error-callback', 'expired-callback'].forEach((callbackName) => {
      it(`should reject ${callbackName} and ignore the old callback after retry`, async () => {
        window.grecaptcha = api;
        const instance = createCaptcha();
        const token = instance.getToken();
        await flush();
        callbacks[0][callbackName]();
        await assert.rejects(token, /try again/);
        const retry = instance.getToken();
        await flush();
        assert.equal(api.reset.firstCall.args[0], 0);
        api.render.firstCall.args[1].callback('stale');
        callbacks[0].callback('fresh');
        assert.equal(await retry, 'fresh');
        assert.equal(api.render.callCount, 1);
      });
    });

    it('should execute once for concurrent callers and reject empty tokens', async () => {
      window.grecaptcha = api;
      const instance = createCaptcha();
      const first = instance.getToken();
      const second = instance.getToken();
      await flush();
      assert.equal(api.execute.callCount, 1);
      callbacks[0].callback('');
      await Promise.all([assert.rejects(first, /empty token/), assert.rejects(second, /empty token/)]);
    });

    it('should reject execution errors and pending work when the form is recreated', async () => {
      window.grecaptcha = api;
      api.execute.throws(new Error('execute failed'));
      const instance = createCaptcha();
      await assert.rejects(instance.getToken(), /execute failed/);
      api.execute.resetBehavior();
      const token = instance.getToken();
      await flush();
      const rejection = assert.rejects(token, /cancelled/);
      instance.dispose();
      callbacks[0].callback('stale');
      instance.onExpired = sandbox.spy();
      callbacks[0]['expired-callback']();
      await rejection;
      assert.equal(instance.onExpired.callCount, 0);
      assert.equal(instance.form.querySelector('[data-captcha-widget]').childElementCount, 0);
      assert.equal(instance.widgetId, undefined);
      assert.equal(api.render.callCount, 1);
      await assert.rejects(instance.getToken(), /removed/);
    });

    it('should not render after disposal while the API is still loading', async () => {
      const instance = createCaptcha();
      const token = instance.getToken();
      const rejection = assert.rejects(token, /cancelled/);
      instance.dispose();
      window.grecaptcha = api;
      document.querySelector('script').dispatchEvent(new window.Event('load'));
      await rejection;
      await flush();
      assert.equal(api.render.callCount, 0);
      assert.equal(api.execute.callCount, 0);
      assert.equal(instance.form.querySelector('[data-captcha-widget]').childElementCount, 0);
    });

    it('should reject missing site keys without changing the spreadsheet v2 path', async () => {
      config = { ...config, siteKey: '' };
      const instance = new GoogleReCaptcha(config, 'captcha', 'captcha', 'form');
      await assert.rejects(instance.getToken(), /site key is missing/);
      const sheetCaptcha = new GoogleReCaptcha(config, 'captcha', 'captcha', 'form', false);
      assert.equal(sheetCaptcha.isV2, false);
    });
  });

  it('marks the captcha as required in the generated component definition', () => {
    const { groups } = readJson('component-definition.json');
    const definitions = groups.flatMap((group) => group.components || []);
    const definition = definitions.find((def) => def.id === CAPTCHA_ID);
    assertCaptchaTemplate(definition);
  });
});
