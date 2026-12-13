const classicScripts = new Map();

export default class GoogleReCaptcha {
  id;

  name;

  config;

  formName;

  loadPromise;

  widgetId;

  widgetPromise;

  script;

  observer;

  pending;

  disposed = false;

  constructor(config, id, name, formName, enableV2 = true) {
    this.config = config;
    this.name = name;
    this.id = id;
    this.formName = formName;
    this.enableV2 = enableV2;
  }

  get isV2() {
    return this.enableV2 && this.config.version === 'v2';
  }

  reset() {
    this.pending?.reject(new Error('reCAPTCHA execution was cancelled.'));
    this.pending = null;
    if (this.widgetId != null) window.grecaptcha.reset(this.widgetId);
  }

  dispose() {
    if (!this.isV2) return;
    this.disposed = true;
    this.observer?.disconnect();
    this.onDispose?.();
    this.reset();
    this.widgetId = undefined;
    this.form?.querySelector('[data-captcha-widget]')?.replaceChildren();
  }

  initializeV2() {
    if (!this.widgetPromise) {
      this.widgetPromise = this.#loadV2Script().then((api) => {
        if (this.disposed) throw new Error('reCAPTCHA form was removed.');
        const container = this.form?.querySelector('[data-captcha-widget]');
        if (!container) throw new Error('reCAPTCHA widget container is missing.');
        const host = document.createElement('div');
        container.replaceChildren(host);
        const complete = (token, error) => {
          const { pending } = this;
          if (this.disposed || container.firstChild !== host || !pending?.executing) return;
          if (!error && token && api.getResponse(this.widgetId) !== token) return;
          this.pending = null;
          if (error) pending.reject(error);
          else if (typeof token !== 'string' || !token) pending.reject(new Error('reCAPTCHA returned an empty token.'));
          else pending.resolve(token);
        };
        this.widgetId = api.render(host, {
          sitekey: this.config.siteKey,
          size: 'invisible',
          callback: (token) => complete(token),
          'expired-callback': () => {
            const error = new Error('reCAPTCHA expired. Please try again.');
            if (this.pending) complete(null, error);
            else if (!this.disposed && container.firstChild === host) this.onExpired?.(error);
          },
          'error-callback': () => complete(null, new Error('reCAPTCHA failed. Please try again.')),
        });
        if (this.widgetId == null) throw new Error('Unable to render reCAPTCHA.');
        return api;
      }).catch((error) => {
        this.widgetPromise = null;
        throw error;
      });
    }
    return this.widgetPromise;
  }

  getV2Token() {
    if (this.pending) return this.pending.promise;
    this.reset();
    const pending = {};
    const promise = new Promise((resolve, reject) => {
      pending.resolve = resolve;
      pending.reject = reject;
      this.initializeV2().then((api) => {
        if (this.pending !== pending || this.disposed) return;
        pending.executing = true;
        api.execute(this.widgetId);
      }).catch((error) => {
        if (this.pending === pending) {
          this.pending = null;
          reject(error);
        }
      });
    });
    pending.promise = promise;
    this.pending = pending;
    return promise;
  }

  #loadScript(url) {
    if (!this.loadPromise) {
      this.loadPromise = new Promise((resolve, reject) => {
        const head = document.head || document.querySelector('head');
        const script = document.createElement('script');
        script.src = url;
        script.async = true;
        script.onload = () => resolve(window.grecaptcha);
        script.onerror = () => reject(new Error(`Failed to load script ${url}`));
        if (this.isV2) this.script = script;
        head.append(script);
      });
    }
    return this.loadPromise;
  }

  #loadV2Script() {
    const url = new URL(this.config.uri || 'https://www.google.com/recaptcha/api.js', document.baseURI);
    url.searchParams.set('render', 'explicit');
    url.searchParams.delete('onload');
    if (!classicScripts.has(url.href)) {
      const promise = new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error('reCAPTCHA loading timed out. Please try again.'));
        }, 15000);
        const existing = [...document.scripts].find((script) => {
          const src = new URL(script.src || document.baseURI);
          return src.origin === url.origin && src.pathname === url.pathname;
        });
        let loaded;
        if (window.grecaptcha?.render) loaded = Promise.resolve(window.grecaptcha);
        else if (existing) {
          loaded = new Promise((onload, onerror) => {
            existing.addEventListener('load', () => onload(window.grecaptcha), { once: true });
            existing.addEventListener('error', () => onerror(new Error('reCAPTCHA script failed to load.')), { once: true });
          });
        } else loaded = this.#loadScript(url.href);
        loaded.then((api) => {
          if (typeof api?.ready !== 'function') throw new Error('reCAPTCHA API is unavailable.');
          api.ready(() => {
            clearTimeout(timer);
            if (typeof api.render !== 'function' || typeof api.execute !== 'function') {
              reject(new Error('reCAPTCHA API is unavailable.'));
            } else resolve(api);
          });
        }).catch((error) => {
          clearTimeout(timer);
          reject(error);
        });
      });
      classicScripts.set(url.href, promise);
      promise.catch(() => {
        classicScripts.delete(url.href);
        this.script?.remove();
        this.script = undefined;
        this.loadPromise = null;
      });
    }
    return classicScripts.get(url.href);
  }

  loadCaptcha(form) {
    if (this.isV2) {
      this.form = form;
      if (form && this.config.siteKey) {
        this.initializeV2().catch((error) => {
          if (!this.disposed) this.onLoadError?.(error);
        });
        return;
      }
    }
    if (form && this.config.siteKey) {
      const submit = form.querySelector('button[type="submit"]');
      const obs = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            const { siteKey } = this.config;
            const url = this.config.uri;
            if (this.config.version === 'enterprise') {
              this.#loadScript(`${url}?render=${siteKey}`);
            } else {
              this.#loadScript(`https://www.google.com/recaptcha/api.js?render=${siteKey}`);
            }
            obs.disconnect();
          }
        });
      });
      if (submit == null) {
        // eslint-disable-next-line no-console
        console.warn('Captcha can not be loaded. Submit button is missing.');
        // eslint-disable-next-line no-alert
        alert('Captcha can not be loaded. Add Submit button.');
      } else {
        if (this.isV2) this.observer = obs;
        obs.observe(submit);
      }
    } else {
      // eslint-disable-next-line no-console
      console.warn('Captcha configuration in missing.');
      // eslint-disable-next-line no-alert
      alert('Captcha can not be loaded. Captcha configuration in missing.');
    }
  }

  async getToken() {
    if (this.isV2) {
      if (this.disposed) throw new Error('reCAPTCHA form was removed.');
      if (!this.config.siteKey) throw new Error('reCAPTCHA site key is missing.');
      return this.getV2Token();
    }
    if (!this.config.siteKey) {
      return null;
    }
    return new Promise((resolve) => {
      const { grecaptcha } = window;
      if (this.config.version === 'enterprise') {
        grecaptcha.enterprise.ready(async () => {
          const submitAction = `submit_${this.formName}_${this.name}`;
          const token = await grecaptcha.enterprise.execute(
            this.config.siteKey,
            { action: submitAction },
          );
          resolve(token);
        });
      } else {
        grecaptcha.ready(async () => {
          const token = await grecaptcha.execute(this.config.siteKey, { action: 'submit' });
          resolve(token);
        });
      }
    });
  }
}
