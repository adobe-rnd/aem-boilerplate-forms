/* eslint-disable one-var */
/** ***********************************************************************
 * ADOBE CONFIDENTIAL
 * ___________________
 *
 * Copyright 2024 Adobe
 * All Rights Reserved.
 *
 * NOTICE: All information contained herein is, and remains
 * the property of Adobe and its suppliers, if any. The intellectual
 * and technical concepts contained herein are proprietary to Adobe
 * and its suppliers and are protected by all applicable intellectual
 * property laws, including trade secret and copyright laws.
 * Dissemination of this information or reproduction of this material
 * is strictly forbidden unless prior written permission is obtained
 * from Adobe.

 * Adobe permits you to use and modify this file solely in accordance with
 * the terms of the Adobe license agreement accompanying it.
 ************************************************************************ */
import { submitSuccess, submitFailure } from '../submit.js';
import {
  createHelpText,
  createLabel,
  updateOrCreateInvalidMsg,
  getCheckboxGroupValue,
  createDropdownUsingEnum,
  createRadioOrCheckboxUsingEnum,
  fetchData,
} from '../util.js';
import registerCustomFunctions, { bindCaptchaToken, preloadFunctionScripts } from './functionRegistration.js';
import { LOG_LEVEL } from '../constant.js';
import { createOptimizedPicture } from '../../../scripts/aem.js';

const formSubscriptions = {};
const formModels = {};
const renderPromises = {};

function disableElement(el, value) {
  el.toggleAttribute('disabled', value === true);
  el.toggleAttribute('aria-readonly', value === true);
}

function compare(fieldVal, htmlVal, type) {
  if (type === 'number') {
    return fieldVal === Number(htmlVal);
  }
  if (type === 'boolean') {
    return fieldVal?.toString() === htmlVal;
  }
  return fieldVal === htmlVal;
}

function handleActiveChild(id, form) {
  form.querySelectorAll('[data-active="true"]').forEach((ele) => ele.removeAttribute('data-active'));
  const field = form.querySelector(`#${id}`);
  if (field) {
    field.closest('.field-wrapper').dataset.active = true;
    field.focus();
    // prevent scroll into view when user clicks on a field.
    if (document.activeElement !== field && !field.contains(document.activeElement)) {
      field.scrollIntoView({ behavior: 'smooth' });
    }
  }
}

export async function fieldChanged(payload, form, generateFormRendition) {
  const { changes, field: fieldModel } = payload;
  const {
    id, name, fieldType, ':type': componentType, readOnly, type, displayValue, displayFormat, displayValueExpression,
    activeChild, qualifiedName,
  } = fieldModel;
  const field = form.querySelector(`#${id}`);
  if (!field) {
    // Check if there's a pending render promise where qualifiedName is a substring
    if (qualifiedName) {
      const matchingKey = Object.keys(renderPromises).find((key) => qualifiedName.includes(key));
      if (matchingKey) {
        await renderPromises[matchingKey];
        // Clear the promise after it's resolved
        delete renderPromises[matchingKey];
        // Retry field changed after the render is complete
        await fieldChanged(payload, form, generateFormRendition);
      }
    }
    return;
  }
  const fieldWrapper = field?.closest('.field-wrapper');
  changes.forEach((change) => {
    const { propertyName, currentValue, prevValue } = change;
    switch (propertyName) {
      case 'required':
        if (currentValue === true) {
          fieldWrapper.dataset.required = '';
        } else {
          fieldWrapper.removeAttribute('data-required');
        }
        break;
      case 'validationMessage':
        {
          const { validity } = payload.field;

          // TODO: File inputs use DOM-based validation for file-specific constraints
          // (accept, maxFileSize, minItems, maxItems) in file.js fileValidation().
          // Worker still handles standard constraints like 'required' for file inputs.
          // Skip worker validation ONLY if it's a file-specific validity state.
          if (field.type === 'file' && validity && (
            validity.acceptMismatch
            || validity.fileSizeMismatch
            || validity.minItemsMismatch
            || validity.maxItemsMismatch
          )) {
            // File component handles file-specific validation, skip worker message
            break;
          }

          if (field.setCustomValidity) {
            if (currentValue && validity && validity.valid === false) {
              field.setCustomValidity(currentValue);
              updateOrCreateInvalidMsg(field, currentValue);
            } else if (!currentValue) {
              // Model says field is valid; clear DOM validation state
              // For file inputs, only clear if there's no custom validity already set
              // (file component may have set file-specific validation errors)
              if (field.type === 'file' && field.validationMessage) {
                // File component has validation error, don't override
                break;
              }
              field.setCustomValidity('');
              updateOrCreateInvalidMsg(field, '');
            }
          }
        }
        break;
      case 'value':
        // Handle undefined currentValue to prevent "undefined" appearing in form fields
        // eslint-disable-next-line no-case-declarations
        const valueToSet = currentValue === undefined ? '' : currentValue;

        if (['number', 'date', 'text', 'email'].includes(field.type) && (displayFormat || displayValueExpression)) {
          field.setAttribute('edit-value', valueToSet);
          field.setAttribute('display-value', displayValue);
          if (document.activeElement !== field) {
            // Native date/number inputs reject formatted text and clear themselves,
            // so only write displayValue while the input is in its text (display) mode.
            if (field.type === 'text') {
              field.value = displayValue;
            } else if (field.value !== String(valueToSet)) {
              field.value = valueToSet;
            }
          }
        } else if (fieldType === 'radio-group' || fieldType === 'checkbox-group') {
          field.querySelectorAll(`input[name=${id}_${name}]`).forEach((el) => {
            const exists = (Array.isArray(valueToSet)
              && valueToSet.some((x) => compare(x, el.value, type.replace('[]', ''))))
              || compare(valueToSet, el.value, type);
            el.checked = exists;
          });
        } else if (fieldType === 'checkbox') {
          field.checked = compare(valueToSet, field.value, type);
        } else if (fieldType === 'plain-text') {
          field.innerHTML = valueToSet;
        } else if (fieldType === 'image') {
          const altText = field?.querySelector('img')?.alt || '';
          field.querySelector('picture')?.replaceWith(createOptimizedPicture(valueToSet, altText));
        } else if (field.type !== 'file') {
          field.value = valueToSet;
        }
        break;
      case 'visible':
        fieldWrapper.dataset.visible = currentValue;
        if (fieldType === 'panel' && fieldWrapper.querySelector('dialog')) {
          const dialog = fieldWrapper.querySelector('dialog');
          if (currentValue === false && dialog.open) {
            dialog.close(); // close triggers the event listener that removes the dialog overlay
          }
        }
        break;
      case 'enabled':
        // If checkboxgroup/radiogroup/drop-down is readOnly then it should remain disabled.
        if (fieldType === 'radio-group' || fieldType === 'checkbox-group') {
          if (readOnly === false) {
            field.querySelectorAll(`input[name=${id}_${name}]`).forEach((el) => {
              disableElement(el, !currentValue);
            });
          }
        } else if (fieldType === 'drop-down') {
          if (readOnly === false) {
            disableElement(field, !currentValue);
          }
        } else if (componentType === 'rating') {
          if (readOnly === false) {
            fieldWrapper.querySelector('.rating')?.classList.toggle('disabled', !currentValue);
          }
        } else {
          field.toggleAttribute('disabled', currentValue === false);
        }
        break;
      case 'readOnly':
        if (fieldType === 'radio-group' || fieldType === 'checkbox-group') {
          field.querySelectorAll(`input[name=${id}_${name}]`).forEach((el) => {
            disableElement(el, currentValue);
          });
        } else if (fieldType === 'drop-down') {
          disableElement(field, currentValue);
        } else if (componentType === 'rating') {
          fieldWrapper.querySelector('.rating')?.classList.toggle('disabled', currentValue === true);
        } else {
          field.toggleAttribute('disabled', currentValue === true);
        }
        break;
      case 'label':
        if (fieldWrapper) {
          let labelEl = fieldWrapper.querySelector('.field-label');
          if (labelEl) {
            labelEl.textContent = currentValue.value;
            labelEl.setAttribute('data-visible', currentValue.visible);
          } else if (fieldType === 'button') {
            field.textContent = currentValue.value;
          } else if (currentValue.value !== '') {
            labelEl = createLabel({
              id,
              label: currentValue,
            });
            fieldWrapper.prepend(labelEl);
          }
        }
        break;
      case 'description':
        if (fieldWrapper) {
          let descriptionEl = fieldWrapper.querySelector('.field-description');
          if (descriptionEl) {
            descriptionEl.innerHTML = currentValue;
          } else if (currentValue !== '') {
            descriptionEl = createHelpText({
              id,
              description: currentValue,
            });
            fieldWrapper.append(descriptionEl);
          }
        }
        break;
      case 'items':
        if (currentValue === null) {
          const removeId = prevValue.id;
          field?.querySelector(`#${removeId}`)?.remove();
        } else {
          const promise = generateFormRendition({ items: [currentValue] }, field?.querySelector('.repeat-wrapper'), form.dataset?.id);
          renderPromises[currentValue?.qualifiedName] = promise;
        }
        break;
      case 'activeChild': handleActiveChild(activeChild, form);
        break;
      case 'valid':
        if (currentValue === true) {
          updateOrCreateInvalidMsg(field, '');
          if (field.validity?.customError) {
            field?.setCustomValidity('');
          }
        } else if (currentValue === false) {
          // Field is invalid, display the model's validation message
          const validationMessage = fieldModel.validationMessage || fieldModel.errorMessage;
          if (validationMessage) {
            field?.setCustomValidity(validationMessage);
            updateOrCreateInvalidMsg(field, validationMessage);
          }
        }
        break;
      case 'enum':
      case 'enumNames':
        if (fieldType === 'radio-group' || fieldType === 'checkbox-group') {
          createRadioOrCheckboxUsingEnum(fieldModel, field);
        } else if (fieldType === 'drop-down') {
          createDropdownUsingEnum(fieldModel, field);
        }
        break;
      default:
        break;
    }
  });
}

function formChanged(payload, form) {
  const { changes } = payload;
  changes.forEach((change) => {
    const { propertyName, currentValue } = change;
    switch (propertyName) {
      case 'activeChild': handleActiveChild(currentValue?.id, form);
        break;
      default:
        break;
    }
  });
}

function handleRuleEngineEvent(e, form, generateFormRendition) {
  const { type, payload } = e;
  if (type === 'fieldChanged') {
    fieldChanged(payload, form, generateFormRendition);
  } else if (type === 'change') {
    formChanged(payload, form);
  } else if (type === 'submitSuccess') {
    submitSuccess(e, form);
  } else if (type === 'submitFailure') {
    submitFailure(e, form);
  }
}

class ValidationBlocked extends Error {}

function bindCaptchaSubmission(form, htmlForm, captcha) {
  if (!captcha?.isV2) return null;
  if (captcha.submission) return captcha.submission;
  let busy = false;
  let handoff = false;
  let started = false;
  let submitUrl;
  const field = form.getElement(captcha.id);
  const surface = htmlForm.querySelector('[data-captcha-widget]');
  const setBusy = (value) => {
    busy = value;
    htmlForm.dataset.submitting = String(value);
    htmlForm.toggleAttribute('aria-busy', value);
  };
  const finish = (error) => {
    handoff = false;
    started = false;
    field.value = '';
    captcha.reset();
    setBusy(false);
    if (error && !(error instanceof ValidationBlocked)) {
      form.logger.error('reCAPTCHA v2 submission failed. See the field validation message for details.');
      updateOrCreateInvalidMsg(surface, error.message);
    }
  };
  const validate = (ordinaryOnly = false) => {
    const errors = [];
    if (ordinaryOnly) {
      form.visit((element) => {
        if (!element.isContainer && element.id !== captcha.id) errors.push(...element.validate());
      });
    } else errors.push(...form.validate());
    if (errors.length) {
      form.logger.warn('reCAPTCHA v2 submission blocked by form validation.');
      htmlForm.querySelector(`[id="${errors[0].fieldName}"]`)?.focus();
      throw new ValidationBlocked('Please correct the invalid fields.');
    }
  };
  const getToken = async () => {
    if (captcha.disposed) throw new Error('reCAPTCHA form was removed.');
    if (busy && !handoff) throw new Error('A form submission is already in progress.');
    try {
      if (handoff) {
        handoff = false;
        form.logger.debug('reCAPTCHA v2: reusing the click-acquired token in the submit rule.');
        return field.value;
      }
      setBusy(true);
      field.value = '';
      updateOrCreateInvalidMsg(surface, '');
      validate(true);
      form.logger.debug('reCAPTCHA v2: requesting an Invisible challenge token.');
      field.value = await captcha.getToken();
      if (captcha.disposed) throw new Error('reCAPTCHA submission was cancelled.');
      validate();
      form.logger.debug('reCAPTCHA v2: token acquired and final validation passed.');
      return field.value;
    } catch (error) {
      if (!captcha.disposed) finish(error);
      throw error;
    }
  };
  const completeRequest = (event) => {
    const { request, targetEvent } = event.payload;
    if (!busy || targetEvent?.type !== 'submit'
      || request?.method !== 'POST' || request.url !== submitUrl) return;
    form.logger.debug(`reCAPTCHA v2: submit request completed with ${event.type}.`);
    finish(event.type === 'requestFailure'
      ? new Error('Form submission failed. Please try again.') : undefined);
  };
  const subscriptions = [
    form.subscribe((event) => {
      submitUrl = event.payload?.action || form.action;
      started = event.payload?.validate_form === false || form.isValid();
      if (!started && busy) finish(new ValidationBlocked());
    }, 'submit'),
    form.subscribe(completeRequest, 'requestSuccess'),
    form.subscribe(completeRequest, 'requestFailure'),
  ];
  const unbindToken = bindCaptchaToken(form, getToken);
  captcha.onLoadError = (error) => {
    form.logger.error('reCAPTCHA v2 script could not be loaded. Retry submission.');
    updateOrCreateInvalidMsg(surface, error.message);
  };
  captcha.onExpired = (error) => {
    form.logger.warn('reCAPTCHA v2 response expired; a fresh token is required.');
    field.value = '';
    if (busy && !started) finish(error);
  };
  captcha.onDispose = () => {
    subscriptions.forEach((subscription) => subscription.unsubscribe());
    unbindToken();
    setBusy(false);
  };
  captcha.submission = {
    async submit(dispatch) {
      if (busy || captcha.disposed) {
        form.logger.warn('reCAPTCHA v2: duplicate or disposed-form submission ignored.');
        return;
      }
      try {
        await getToken();
        handoff = true;
        dispatch();
        handoff = false;
        await form.waitForPromises();
        if (!started && busy) finish();
      } catch (error) {
        if (busy) finish(error);
      }
    },
  };
  return captcha.submission;
}

function applyRuleEngine(htmlForm, form, captcha) {
  const captchaSubmission = bindCaptchaSubmission(form, htmlForm, captcha);
  htmlForm.addEventListener('change', (e) => {
    const field = e.target;
    const { value, name, checked } = field;
    const { id } = field.closest('.field-wrapper').dataset;
    if ((field.type === 'checkbox' && field.dataset.fieldType === 'checkbox-group')) {
      const val = getCheckboxGroupValue(name, htmlForm);
      const el = form.getElement(id);
      el.value = val;
    } else if ((field.type === 'radio' && field.dataset.fieldType === 'radio-group')) {
      const el = form.getElement(id);
      el.value = value;
    } else if (field.type === 'checkbox') {
      form.getElement(id).value = checked ? value : field.dataset.uncheckedValue;
    } else if (field.type === 'file') {
      form.getElement(id).value = Array.from(e?.detail?.files || field.files || []);
    } else {
      form.getElement(id).value = value;
    }
    // console.log(JSON.stringify(form.exportData(), null, 2));
  });

  htmlForm.addEventListener('focusin', (e) => {
    const field = e.target;
    let { id } = field;
    if (['radio', 'checkbox'].includes(field?.type)) {
      id = field.closest('.field-wrapper').dataset.id;
    }
    form.getElement(id)?.focus();
  });

  htmlForm.addEventListener('click', async (e) => {
    const button = captchaSubmission ? e.target.closest('button') : e.target;
    if (button?.tagName === 'BUTTON') {
      const element = form.getElement(button.id);
      if (button.type === 'submit' && captcha) {
        if (captchaSubmission) {
          e.preventDefault();
          await captchaSubmission.submit(() => element?.dispatch({ type: 'click' }));
          return;
        }
        const token = await captcha.getToken();
        form.getElement(captcha.id).value = token;
      }
      if (element) {
        element.dispatch({ type: 'click' });
      }
    }
  });
  if (captchaSubmission) {
    htmlForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const button = e.submitter || htmlForm.querySelector('button[type="submit"]');
      if (button) captchaSubmission.submit(() => form.getElement(button.id)?.dispatch({ type: 'click' }));
    });
  }
}

// Field property names in fieldChanged payload (af2-web-runtime)
const FIELD_CHANGE_PROPERTIES = new Set([
  'activeChild', 'checked', 'description', 'enabled', 'enum', 'enumNames',
  'errorMessage', 'items', 'label', 'maximum', 'minimum', 'readOnly',
  'required', 'valid', 'validationMessage', 'validity', 'value', 'visible',
]);

function applyFieldChangeToFormModel(form, payload, onlyNotifyView = false) {
  const { changes } = payload;
  const fieldId = payload.field?.id;
  if (form && fieldId) {
    const element = form.getElement(fieldId);
    if (!element) return;
    try {
      if (onlyNotifyView) {
        /* eslint-disable-next-line no-underscore-dangle */
        element._onlyViewNotify = true;
      }
      changes?.forEach((change) => {
        const { propertyName, currentValue } = change;
        if (propertyName.startsWith('properties.')) {
          element.properties[propertyName.split('properties.')[1]] = currentValue;
        } else if (FIELD_CHANGE_PROPERTIES.has(propertyName)) {
          try {
            element[propertyName] = currentValue;
          } catch (err) {
            // Fallback for read-only properties; update model via _setProperty
            /* eslint-disable-next-line no-underscore-dangle */
            if (typeof element._setProperty === 'function') {
              /* eslint-disable-next-line no-underscore-dangle */
              element._setProperty(propertyName, currentValue);
            }
          }
        }
      });
    } finally {
      if (onlyNotifyView) {
        /* eslint-disable-next-line no-underscore-dangle */
        element._onlyViewNotify = false;
      }
    }
  }
}

export async function loadRuleEngine(formDef, htmlForm, captcha, genFormRendition, data) {
  if (htmlForm.dataset.source === 'sheet') return;
  if (captcha?.isV2 && captcha.submission) return;
  const ruleEngine = await import('./model/afb-runtime.min.js');
  const form = ruleEngine.restoreFormInstance(formDef, data, { logLevel: LOG_LEVEL });
  window.myForm = form;
  formModels[htmlForm.dataset?.id] = form;
  const subscriptions = formSubscriptions[htmlForm.dataset?.id];
  form.subscribe((e) => {
    handleRuleEngineEvent(e, htmlForm, genFormRendition);
    const fieldId = e.payload?.field?.id;
    if (fieldId) {
      const subs = formSubscriptions[htmlForm.dataset?.id];
      const sub = subs?.get(fieldId);
      if (sub?.listenChanges) {
        try {
          sub.callback(sub.fieldDiv, e.payload.field, 'change', e.payload);
        } catch (err) {
          console.error(`Error in subscription callback for field "${fieldId}":`, err);
        }
      }
    }
  }, 'fieldChanged');
  form.subscribe((e) => {
    handleRuleEngineEvent(e, htmlForm, genFormRendition);
  }, 'change');
  form.subscribe((e) => {
    handleRuleEngineEvent(e, htmlForm);
  }, 'submitSuccess');
  form.subscribe((e) => {
    handleRuleEngineEvent(e, htmlForm);
  }, 'submitFailure');
  form.subscribe((e) => {
    handleRuleEngineEvent(e, htmlForm);
  }, 'submitError');
  applyRuleEngine(htmlForm, form, captcha);
  if (subscriptions) {
    subscriptions.forEach((subscription, id) => {
      const { callback, fieldDiv } = subscription;
      const model = form.getElement(id);
      callback(fieldDiv, model, 'register');
    });
  }
  form.dispatch(new CustomEvent('formViewInitialized'));
}

async function initializeRuleEngineWorker(formDef, renderHTMLForm) {
  if (typeof Worker === 'undefined') {
    // No worker: fetch prefill only when enabled (worker path does the same in RuleEngineWorker.js)
    const needsPrefill = formDef?.properties?.['fd:formDataEnabled'] === true;
    const data = needsPrefill ? await fetchData(formDef?.id, window.location.search || '') : null;
    const ruleEngine = await import('./model/afb-runtime.min.js');
    const formDefWithData = { ...formDef, ...(data != null && { data }) };
    const afbForm = ruleEngine.createFormInstance(formDefWithData, undefined, LOG_LEVEL);
    const formState = afbForm.getState(true);
    const response = await renderHTMLForm(formState, data);
    if (response?.form) {
      // Wire DOM events to the model, same as the worker path does after restoreState.
      // dataset.id must be set before loadRuleEngine keys into formModels.
      response.form.dataset.id = formDef.id;
      await loadRuleEngine(
        formState,
        response.form,
        response.captcha,
        response.generateFormRendition,
        data,
      );
    }
    return { ...response, afbForm: formModels[formDef.id] ?? afbForm };
  }
  const myWorker = new Worker(`${window.hlx.codeBasePath}/blocks/form/rules/RuleEngineWorker.js`, { type: 'module' });
  // Pass the current URL to the worker for log level determination
  const currentUrl = window.location.href;
  // Trigger the worker to start form initialization
  myWorker.postMessage({
    name: 'createFormInstance',
    payload: {
      ...formDef,
      search: window.location.search || '',
    },
    codeBasePath: window.hlx.codeBasePath,
    url: currentUrl, // Pass URL for log level determination
  });

  return new Promise((resolve) => {
    let form,
      captcha,
      data,
      generateFormRendition;
    myWorker.addEventListener('message', async (e) => {
      // main thread starts html rendering
      if (e.data.name === 'renderForm') {
        const response = await renderHTMLForm(e.data.payload);
        form = response.form;
        captcha = response.captcha;
        data = response.data;
        generateFormRendition = response.generateFormRendition;
        form?.classList.add('loading');
        // informing the worker that html form rendition is complete
        myWorker.postMessage({
          name: 'decorated',
        });
        resolve({ ...response, afbForm: null });
      }

      if (e.data.name === 'restoreState') {
        const { state } = e.data.payload;
        loadRuleEngine(state, form, captcha, generateFormRendition, data);
      }

      if (e.data.name === 'applyFieldChanges') {
        const { fieldChanges: changes } = e.data.payload;
        const formModel = formModels[form?.dataset?.id];
        if (Array.isArray(changes)) {
          if (form && formModel) {
            await changes.reduce(
              (promise, payload) => promise.then(async () => {
                await fieldChanged(payload, form, generateFormRendition);
                applyFieldChangeToFormModel(formModel, payload, true);
              }),
              Promise.resolve(),
            );
          }
        } else if (changes) {
          await fieldChanged(changes, form, generateFormRendition);
          if (formModel) applyFieldChangeToFormModel(formModel, changes, true);
        }
      }

      if (e.data.name === 'applyLiveFormChange') {
        const { payload } = e.data;
        const { changes } = payload;
        const formModel = formModels[form?.dataset?.id];
        if (formModel) {
          changes?.forEach((change) => {
            const { propertyName, currentValue } = change;
            if (propertyName.includes('properties.')) {
              const key = propertyName.split('properties.')[1];
              formModel.getPropertiesManager().updateSimpleProperty(key, currentValue);
            }
          });
        }
      }

      if (e.data.name === 'sync-complete') {
        form?.classList.remove('loading');
      }
    });
  });
}

export async function initAdaptiveForm(formDef, createForm) {
  preloadFunctionScripts(formDef?.properties?.customFunctionsPath, window.hlx?.codeBasePath);
  await registerCustomFunctions(formDef?.properties?.customFunctionsPath || '/blocks/form/functions.js', window.hlx?.codeBasePath);
  const response = await initializeRuleEngineWorker(formDef, createForm);
  return { form: response?.form, afbForm: response?.afbForm };
}

/**
 * Registers a custom component callback for a form field.
 *
 * Always use `{ listenChanges: true }` for new components. The callback is invoked:
 * - Once with eventType='register' when the form model is ready
 * - On every fieldChanged event with eventType='change' (when listenChanges is true)
 *
 * For panel/container components that watch child items, call `subscribe()` on each
 * child's DOM wrapper element inside the parent's 'register' callback. Use the
 * `[data-id="..."]` selector to find child wrappers (not `#id` which targets inputs).
 *
 * @param {HTMLElement} fieldDiv - The field's DOM wrapper. Must have `dataset.id`
 *   matching the field model's id (set automatically by createFieldWrapper).
 * @param {string} formId - The form's identifier (`htmlForm.dataset.id`).
 * @param {Function} callback - Invoked as:
 *   - Register: `callback(fieldDiv, fieldModel, 'register')`
 *   - Change:   `callback(fieldDiv, fieldModel, 'change', payload)`
 *     where `payload.changes` is an array of `{propertyName, currentValue, prevValue}`.
 * @param {Object} [options]
 * @param {boolean} [options.listenChanges=false] - When true, forward fieldChanged
 *   events to this callback. Always set to true for new components.
 *
 * @example
 * // Recommended: register + change forwarding
 * subscribe(fieldDiv, formId, (el, model, eventType, payload) => {
 *   if (eventType === 'register') {
 *     // one-time setup
 *   } else if (eventType === 'change') {
 *     payload?.changes?.forEach((change) => {
 *       // handle property changes (value, enum, visible, etc.)
 *     });
 *   }
 * }, { listenChanges: true });
 *
 * @example
 * // Panel with child subscriptions (no model.subscribe needed):
 * subscribe(panelEl, formId, (el, model, eventType) => {
 *   if (eventType === 'register') {
 *     const checkbox = model.items?.find(i => i.fieldType === 'checkbox');
 *     if (checkbox) {
 *       const childWrapper = el.querySelector(`[data-id="${checkbox.id}"]`);
 *       subscribe(childWrapper, formId, (_el, _m, childEvt, childPayload) => {
 *         if (childEvt === 'change') { handleChildChanges(childPayload); }
 *       }, { listenChanges: true });
 *     }
 *   }
 * }, { listenChanges: true });
 */
export function subscribe(fieldDiv, formId, callback, options) {
  if (callback) {
    // Check if a subscription map already exists for this form
    let subscriptions = formSubscriptions[formId];
    if (!subscriptions) {
      subscriptions = new Map();
      formSubscriptions[formId] = subscriptions;
    }
    // In case of custom components inside repeatable panels,
    //  the subscribe callback is triggered after form is initialised
    if (formModels[formId]) {
      const form = formModels[formId];
      callback(fieldDiv, form.getElement(fieldDiv?.dataset?.id), 'register');
    }
    const listenChanges = options?.listenChanges === true;
    // Add the new subscription to the existing map
    subscriptions.set(fieldDiv?.dataset?.id, { callback, fieldDiv, listenChanges });
  }
}
