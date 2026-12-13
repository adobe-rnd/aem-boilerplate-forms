/* eslint-env mocha, node */
/**
 * Unit tests for loadRuleEngine in blocks/form/rules/index.js.
 * Covers restoring form state (worker restore flow).
 */
import assert from 'assert';
import Sinon from 'sinon';
import { loadRuleEngine, fieldChanged } from '../../blocks/form/rules/index.js';
import GoogleReCaptcha from '../../blocks/form/integrations/recaptcha.js';
import registerCustomFunctions from '../../blocks/form/rules/functionRegistration.js';
import { createForm } from '../../blocks/form/form.js';

describe('Rule engine', () => {
  const formId = 'test-form-id';

  beforeEach(() => {
    global.window = global.window || {};
    global.window.myForm = null;
  });

  describe('EDS v2 Invisible submission', () => {
    let sandbox;
    let htmlForm;
    let model;
    let captcha;
    let api;
    let callbacks;
    let transport;
    let previousCaptcha;
    let previousObserver;
    let sequence = 0;
    const flush = () => new Promise((resolve) => { setImmediate(resolve); });
    const response = (status = 200) => ({
      ok: status === 200,
      status,
      headers: { get: () => 'application/json', forEach: () => {} },
      json: async () => ({}),
    });

    async function initialize(rule = false) {
      const config = { siteKey: 'test-key', version: 'v2', uri: `https://www.google.com/recaptcha/api.js?case=submit-${sequence}` };
      const definition = {
        id: 'v2-form',
        adaptiveform: '0.10.0',
        action: 'https://example.test/submit',
        items: [
          {
            id: 'name', name: 'name', fieldType: 'text-input', required: true, value: 'Ada',
          },
          {
            id: 'security',
            name: 'security',
            fieldType: 'panel',
            items: [{
              id: 'captcha',
              name: 'captcha',
              fieldType: 'captcha',
              required: true,
              captchaDisplayMode: 'invisible',
              properties: { 'fd:captcha': { config } },
            }],
          },
          {
            id: 'send',
            name: 'send',
            fieldType: 'button',
            buttonType: 'submit',
            ...(rule ? { events: { click: typeof rule === 'string' ? rule : 'submitForm()' } } : {}),
          },
        ],
      };
      captcha = new GoogleReCaptcha(config, 'captcha', 'captcha', 'form');
      captcha.loadCaptcha(htmlForm);
      await registerCustomFunctions();
      await loadRuleEngine(definition, htmlForm, captcha, Sinon.stub());
      model = window.myForm;
      return definition;
    }

    beforeEach(() => {
      sandbox = Sinon.createSandbox();
      sequence += 1;
      htmlForm = document.createElement('form');
      htmlForm.dataset.id = 'v2-form';
      htmlForm.innerHTML = '<div class="field-wrapper" data-id="name"><input id="name"></div>'
        + '<div class="field-wrapper"><div id="captcha" data-captcha-widget></div></div>'
        + '<div class="field-wrapper"><button id="send" type="submit"><span>Submit</span></button></div>';
      htmlForm.noValidate = true;
      const parent = document.createElement('div');
      parent.append(htmlForm);
      document.body.append(parent);
      callbacks = [];
      const responses = [];
      api = {
        ready: (callback) => callback(),
        render: sandbox.spy((container, options) => {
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
        execute: sandbox.spy(),
        getResponse: (id) => responses[id] || '',
        reset: sandbox.spy((id) => { responses[id] = ''; }),
      };
      previousCaptcha = window.grecaptcha;
      previousObserver = global.IntersectionObserver;
      global.IntersectionObserver = sandbox.stub().returns({
        observe: sandbox.spy(), disconnect: sandbox.spy(),
      });
      window.grecaptcha = api;
      transport = sandbox.stub(global, 'fetch').resolves(response());
    });

    afterEach(() => {
      captcha?.dispose();
      sandbox.restore();
      window.grecaptcha = previousCaptcha;
      global.IntersectionObserver = previousObserver;
      document.body.innerHTML = '';
    });

    it('should validate ordinary fields before executing and keep CAPTCHA required', async () => {
      await initialize();
      model.getElement('name').value = '';
      htmlForm.querySelector('button').click();
      await flush();
      assert.equal(api.execute.callCount, 0);
      assert.equal(api.render.callCount, 1);
      assert.equal(transport.callCount, 0);
      assert.equal(model.captcha.required, true);
      assert.equal(htmlForm.dataset.submitting, 'false');
    });

    [false, true].forEach((rule) => {
      it(`should execute and POST once for double clicks with ${rule ? 'an authored submit rule' : 'the default submit button'}`, async () => {
        await initialize(rule);
        htmlForm.querySelector('span').click();
        htmlForm.querySelector('button').click();
        await flush();
        assert.equal(api.execute.callCount, 1);
        callbacks[0].callback('raw-token');
        await flush();
        assert.equal(transport.callCount, 1);
        const { body } = transport.firstCall.args[1];
        const metadata = JSON.parse(body.get('submitMetadata'));
        assert.deepEqual(metadata.captchaInfo, { '$form.security.captcha': 'raw-token' });
        assert.equal(model.captcha.value, '');
        assert.equal(htmlForm.dataset.submitting, 'false');
      });
    });

    it('should validate the acquired token once before handoff and retain runtime transport validation', async () => {
      await initialize(true);
      const validate = sandbox.spy(model, 'validate');
      htmlForm.querySelector('button').click();
      await flush();
      assert.equal(validate.callCount, 0);
      callbacks[0].callback('token');
      await flush();
      assert.equal(validate.callCount, 2);
      assert.equal(transport.callCount, 1);
      assert.equal(htmlForm.dataset.submitting, 'false');
      assert.equal(model.captcha.value, '');
    });

    it('should use the same acquisition for native keyboard submission', async () => {
      await initialize();
      htmlForm.dispatchEvent(new window.SubmitEvent('submit', {
        bubbles: true, cancelable: true, submitter: htmlForm.querySelector('button'),
      }));
      await flush();
      callbacks[0].callback('keyboard-token');
      await flush();
      assert.equal(api.execute.callCount, 1);
      assert.equal(transport.callCount, 1);
    });

    it('should acquire through the registered hook for a rule-driven submit', async () => {
      await initialize(true);
      model.getElement('send').dispatch({ type: 'click' });
      await flush();
      callbacks[0].callback('rule-token');
      await flush();
      assert.equal(api.execute.callCount, 1);
      assert.equal(transport.callCount, 1);
    });

    [
      false,
      true,
      "submitForm('custom:completed', 'custom:failed', 'multipart/form-data', null, false())",
    ].forEach((rule) => {
      it(`should block fields changed during the challenge and allow retry with submit rule ${rule}`, async () => {
        await initialize(rule);
        htmlForm.querySelector('button').click();
        await flush();
        model.getElement('name').value = '';
        callbacks[0].callback('token');
        await flush();
        assert.equal(transport.callCount, 0);
        assert.equal(htmlForm.dataset.submitting, 'false');
        assert.equal(model.captcha.value, '');
        model.getElement('name').value = 'Ada';
        htmlForm.querySelector('button').click();
        await flush();
        callbacks[0].callback('fresh');
        await flush();
        assert.equal(api.execute.callCount, 2);
        assert.equal(transport.callCount, 1);
        assert.equal(htmlForm.dataset.submitting, 'false');
        assert.equal(model.captcha.value, '');
      });
    });

    it('should complete and unlock an explicitly validation-bypassed submit', async () => {
      await initialize("submitForm('custom:completed', 'custom:failed', 'multipart/form-data', null, false())");
      const completed = sandbox.spy();
      model.subscribe(completed, 'completed');
      const validate = sandbox.spy(model, 'validate');
      htmlForm.querySelector('button').click();
      await flush();
      callbacks[0].callback('token');
      await flush();
      assert.equal(validate.callCount, 1);
      assert.equal(transport.callCount, 1);
      assert.equal(completed.callCount, 1);
      assert.equal(htmlForm.dataset.submitting, 'false');
      assert.equal(model.captcha.value, '');
    });

    it('should show callback failure and allow a fresh-token retry', async () => {
      await initialize();
      htmlForm.querySelector('button').click();
      await flush();
      callbacks[0]['error-callback']();
      await flush();
      assert.match(htmlForm.querySelector('.field-description').textContent, /failed/);
      assert.equal(htmlForm.dataset.submitting, 'false');
      htmlForm.querySelector('button').click();
      await flush();
      api.render.firstCall.args[1].callback('stale');
      callbacks[0].callback('fresh');
      await flush();
      assert.equal(transport.callCount, 1);
      const metadata = JSON.parse(transport.firstCall.args[1].body.get('submitMetadata'));
      assert.equal(metadata.captchaInfo['$form.security.captcha'], 'fresh');
      assert.equal(api.render.callCount, 1);
    });

    it('should not replay a failed POST and acquire a new token on user retry', async () => {
      await initialize();
      transport.onFirstCall().resolves(response(500));
      htmlForm.querySelector('button').click();
      await flush();
      callbacks[0].callback('first');
      await flush();
      assert.equal(transport.callCount, 1);
      assert.equal(htmlForm.dataset.submitting, 'false');
      htmlForm.querySelector('button').click();
      await flush();
      callbacks[0].callback('second');
      await flush();
      assert.equal(transport.callCount, 2);
      const metadata = JSON.parse(transport.secondCall.args[1].body.get('submitMetadata'));
      assert.equal(metadata.captchaInfo['$form.security.captcha'], 'second');
    });

    [200, 500].forEach((status) => {
      it(`should preserve custom ${status === 200 ? 'success' : 'failure'} handlers and allow another submit`, async () => {
        await initialize("submitForm('custom:completed', 'custom:failed', 'multipart/form-data')");
        transport.resolves(response(status));
        const eventName = status === 200 ? 'completed' : 'failed';
        const handler = sandbox.spy();
        model.subscribe(handler, eventName);
        htmlForm.querySelector('button').click();
        await flush();
        callbacks[0].callback('first-token');
        await flush();
        assert.equal(handler.callCount, 1);
        assert.equal(htmlForm.dataset.submitting, 'false');
        assert.equal(model.captcha.value, '');
        htmlForm.querySelector('button').click();
        await flush();
        callbacks[0].callback('second-token');
        await flush();
        assert.equal(handler.callCount, 2);
        assert.equal(transport.callCount, 2);
        const metadata = JSON.parse(transport.secondCall.args[1].body.get('submitMetadata'));
        assert.equal(metadata.captchaInfo['$form.security.captcha'], 'second-token');
      });
    });

    it('should not unlock for unrelated request completion while the submit is pending', async () => {
      await initialize();
      let resolveSubmit;
      transport.callsFake(() => new Promise((resolve) => { resolveSubmit = resolve; }));
      htmlForm.querySelector('button').click();
      await flush();
      callbacks[0].callback('token');
      await flush();
      model.dispatch({
        type: 'requestSuccess',
        payload: {
          request: { url: model.action, method: 'POST' },
          targetEvent: { type: 'click' },
        },
      });
      model.dispatch({
        type: 'requestFailure',
        payload: {
          request: { url: 'https://example.test/other', method: 'POST' },
          targetEvent: { type: 'submit' },
        },
      });
      htmlForm.querySelector('button').click();
      await flush();
      assert.equal(htmlForm.dataset.submitting, 'true');
      assert.equal(api.execute.callCount, 1);
      assert.equal(transport.callCount, 1);
      resolveSubmit(response());
      await flush();
      assert.equal(htmlForm.dataset.submitting, 'false');
    });

    it('should unlock, log a callback error without credentials and allow retry', async () => {
      await initialize();
      const errorLog = sandbox.spy(model.logger, 'error');
      const debugLog = sandbox.spy(model.logger, 'debug');
      const warningLog = sandbox.spy(model.logger, 'warn');
      htmlForm.querySelector('button').click();
      await flush();
      htmlForm.querySelector('button').click();
      callbacks[0]['error-callback']();
      await flush();
      assert.equal(htmlForm.dataset.submitting, 'false');
      assert.equal(transport.callCount, 0);
      assert.match(htmlForm.querySelector('.field-description').textContent, /failed/);
      assert.equal(errorLog.callCount, 1);
      assert.equal(warningLog.callCount, 1);
      assert.ok(debugLog.called);
      htmlForm.querySelector('button').click();
      await flush();
      callbacks[0].callback('private-response-token');
      await flush();
      assert.equal(transport.callCount, 1);
      assert.equal(htmlForm.dataset.submitting, 'false');
      const logs = [...errorLog.args, ...warningLog.args, ...debugLog.args].flat().join(' ');
      assert.ok(!logs.includes('private-response-token'));
      assert.ok(!logs.includes('test-key'));
    });

    it('should recreate only the reset form and keep multiple forms isolated', async () => {
      const definition = await initialize();
      const first = await createForm(definition);
      const second = await createForm({ ...definition, id: 'another-form' });
      const parent = document.createElement('div');
      parent.append(first.form, second.form);
      document.body.append(parent);
      try {
        first.form.dataset.id = definition.id;
        await loadRuleEngine(definition, first.form, first.captcha, Sinon.stub());
        assert.notEqual(
          first.form.querySelector('[data-captcha-widget]'),
          second.form.querySelector('[data-captcha-widget]'),
        );
        first.form.querySelector('button').click();
        await flush();
        const cancelledWidget = api.execute.lastCall.args[0];
        first.form.reset();
        await flush();
        callbacks[cancelledWidget].callback('cancelled-token');
        await flush();
        assert.equal(transport.callCount, 0);
        assert.equal(first.form.isConnected, false);
        assert.equal(second.form.isConnected, true);
        const replacement = parent.querySelector('form');
        replacement.querySelector('button').click();
        await flush();
        assert.equal(api.execute.callCount, 2);
        callbacks[api.execute.lastCall.args[0]]['error-callback']();
        await flush();
        assert.equal(replacement.dataset.submitting, 'false');
      } finally {
        first.captcha.dispose();
        second.captcha.dispose();
      }
    });

    ['v2', 'v3', 'enterprise'].forEach((version) => {
      it(`should use configured ${version} acquisition with independent spreadsheet transport and reset`, async () => {
        sandbox.stub(global, 'btoa').callsFake((value) => Buffer.from(value, 'latin1').toString('base64'));
        const definition = await initialize();
        definition.items[1].items[0].properties['fd:captcha'].config.version = version;
        if (version !== 'v2') api.execute = sandbox.stub().resolves('sheet-token');
        api.enterprise = { ready: (callback) => callback(), execute: sandbox.stub().resolves('sheet-token') };
        const sheet = await createForm(definition, undefined, 'sheet');
        const parent = document.createElement('div');
        parent.append(sheet.form);
        document.body.append(parent);
        try {
          await loadRuleEngine(definition, sheet.form, sheet.captcha, Sinon.stub());
          assert.equal(window.myForm, model);
          assert.equal(sheet.captcha.submission, undefined);
          assert.equal(sheet.captcha.isV2, version === 'v2');
          assert.equal(!!sheet.form.querySelector('[data-captcha-widget]'), version === 'v2');
          sheet.form.querySelector('#name').value = 'Ada';
          assert.equal(sheet.form.checkValidity(), true, sheet.form.outerHTML);
          assert.equal(sheet.form.dataset.source, 'sheet');
          assert.notEqual(sheet.form.dataset.submitting, 'true');
          sheet.form.dispatchEvent(new window.SubmitEvent('submit', {
            bubbles: true, cancelable: true, submitter: sheet.form.querySelector('button'),
          }));
          await flush();
          assert.equal(sheet.form.querySelector('.error-message'), null, sheet.form.outerHTML);
          if (version === 'v2') {
            assert.equal(transport.callCount, 0);
            callbacks[api.execute.lastCall.args[0]].callback('sheet-token');
            await flush();
          }
          assert.equal(transport.callCount, 1);
          const request = transport.firstCall.args[1];
          assert.equal(request.method, 'POST');
          assert.equal(JSON.parse(request.body).data['g-recaptcha-response'], 'sheet-token');
          assert.equal(sheet.form.isConnected, false);
          assert.equal(parent.querySelector('form').dataset.source, 'sheet');
          assert.equal(window.myForm, model);
          assert.equal(sheet.captcha.submission, undefined);
        } finally {
          sheet.captcha.dispose();
        }
      });
    });

    it('should keep v3 and Enterprise fields form-local without leaking into CAPTCHA-free forms', async () => {
      const definition = await initialize();
      const definitions = ['v3', 'enterprise'].map((version) => {
        const result = structuredClone(definition);
        result.id = `${version}-form`;
        const field = result.items[1].items[0];
        field.id = `${version}-captcha`;
        field.name = field.id;
        field.properties['fd:captcha'].config = {
          version, siteKey: `${version}-key`, uri: 'https://www.google.com/recaptcha/api.js',
        };
        return result;
      });
      const [v3, enterprise] = await Promise.all(definitions.map((item) => createForm(item)));
      const noCaptcha = await createForm({
        ...definition, id: 'without-captcha', items: [definition.items[0], definition.items[2]],
      });
      assert.equal(noCaptcha.captcha, undefined);
      assert.equal(v3.captcha.id, 'v3-captcha');
      assert.equal(enterprise.captcha.id, 'enterprise-captcha');
      [v3, enterprise].forEach(({ form: rendered, captcha: integration }) => {
        assert.equal(integration.isV2, false);
        assert.equal(rendered.querySelector('.captcha-wrapper').textContent, 'CAPTCHA');
        assert.equal(rendered.querySelector('[data-captcha-widget]'), null);
      });
      api.execute = sandbox.stub().resolves('v3-token');
      api.enterprise = { ready: (callback) => callback(), execute: sandbox.stub().resolves('enterprise-token') };
      assert.equal(await v3.captcha.getToken(), 'v3-token');
      assert.equal(await enterprise.captcha.getToken(), 'enterprise-token');
      assert.deepEqual(api.execute.firstCall.args, ['v3-key', { action: 'submit' }]);
      assert.deepEqual(api.enterprise.execute.firstCall.args, [
        'enterprise-key',
        { action: `submit_${enterprise.captcha.formName}_enterprise-captcha` },
      ]);
    });
  });

  describe('loadRuleEngine', () => {
    const minimalFormState = {
      id: formId,
      action: '/submit',
      ':itemsOrder': [],
      metadata: {},
      adaptiveform: '0.10.0',
    };

    it('restores form state and sets window.myForm', async () => {
      const htmlForm = document.createElement('form');
      htmlForm.dataset.id = formId;
      const genFormRendition = Sinon.stub();

      await loadRuleEngine(minimalFormState, htmlForm, null, genFormRendition, null);

      assert.ok(global.window.myForm, 'window.myForm should be set after loadRuleEngine');
    });

    it('restores form state with no prefill data', async () => {
      const htmlForm = document.createElement('form');
      htmlForm.dataset.id = formId;

      await loadRuleEngine(minimalFormState, htmlForm, null, Sinon.stub(), null);

      assert.ok(global.window.myForm);
    });
  });

  describe('fieldChanged display/edit value handling', () => {
    const buildForm = (inputType) => {
      const form = document.createElement('form');
      form.innerHTML = '<div class="field-wrapper"><input id="dob" name="dob"></div>';
      const input = form.querySelector('input');
      input.type = inputType;
      document.body.append(form);
      return { form, input };
    };
    const payload = {
      field: {
        id: 'dob',
        name: 'dob',
        fieldType: 'date-input',
        type: 'string',
        displayFormat: 'dd MMMM, yyyy',
        displayValue: '23 October, 2026',
      },
      changes: [{ propertyName: 'value', currentValue: '2026-10-23', prevValue: '2026-10-22' }],
    };

    afterEach(() => {
      document.body.innerHTML = '';
    });

    it('should write the display value when the input is in text (display) mode', async () => {
      const { form, input } = buildForm('text');
      await fieldChanged(payload, form, Sinon.stub());
      assert.strictEqual(input.value, '23 October, 2026');
    });

    it('should never write the readable display value into a native date input', async () => {
      const { form, input } = buildForm('date');
      await fieldChanged(payload, form, Sinon.stub());
      assert.strictEqual(input.value, '2026-10-23');
    });

    it('should not touch the value of the focused field', async () => {
      const { form, input } = buildForm('date');
      input.value = '2026-10-22';
      input.focus();
      await fieldChanged(payload, form, Sinon.stub());
      assert.strictEqual(input.value, '2026-10-22');
    });
  });
});
