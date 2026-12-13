# Rules Engine Architecture

This document describes the rules-based form engine in `blocks/form/rules/`, how it evaluates expressions, manages state, and integrates custom functions.

## Generated Bundles — Do Not Edit

These files are generated from upstream packages and must not be edited manually:

| File | Source Package | Update Command |
|------|---------------|----------------|
| rules/model/afb-runtime.js | @aemforms/af-core | npm run update:core |
| rules/model/afb-events.js | @aemforms/af-core | npm run update:core |
| rules/model/afb-formatters.js | @aemforms/af-formatters | npm run update:formatters |
| rules/formula/* | @adobe/json-formula | npm run update:formula |
| rules/functions.js | @aemforms/af-custom-functions | npm run update:functions |

**Note:** Rollup configurations are in `rollup/`. Each bundle also has a .min.js variant generated.

The existing controller in `rules/index.js` coordinates classic v2 acquisition
for clicks and rules. A thin `fetchCaptchaToken` wrapper in
`functionRegistration.js` routes v2 to that form's acquisition function and
delegates other modes to the upstream function. It is installed before
project-specific functions, preserving custom overrides without editing
generated functions/runtime bundles or introducing circular controller imports.

## Classic reCAPTCHA v2 Invisible

For EDS forms, `properties["fd:captcha"].config.version === "v2"`
selects the Invisible widget path in `integrations/recaptcha.js`. It loads the
configured classic API URL with `render=explicit`, waits for `grecaptcha.ready`,
renders once with `size=invisible` as soon as the form and API are ready, so
Google can display its badge before submission. Token acquisition waits for
that initialization and only then executes the returned widget ID (including 0).
Token resets preserve the widget and its host; disposal resets it and removes
the host contents. V3 and Enterprise retain their submit-button observer. Script insertion stays
in the existing loader. V2 reuses a matching classic script already on the page,
with form-local readiness and retry promises rather than a shared script registry.

The submit-button click path, native submit events from keyboard/requestSubmit,
and the registered token hook used by authored `submitForm()` rules share one
form-bound acquisition adapter. It validates ordinary fields first, without
relaxing the CAPTCHA's required constraint. After receiving a token it validates
the entire model, including changes made while the challenge was open.
This acquisition check remains necessary for authored `submitForm` calls that
explicitly bypass runtime validation. Otherwise the runtime also validates
immediately before transport.
A click that invokes an authored submit rule hands the same token to the hook
without repeating acquisition validation or executing twice. Concurrent attempts are rejected or ignored at
these entry points.

Provider errors and expiration reject the pending acquisition and use the
existing field-validation message surface. There is no custom challenge-duration
timer: acquisition completes through Google's success/error/expired callbacks,
or is cancelled by explicit reset/disposal. If a challenge is abandoned without
a callback, acquisition can remain pending until reset; there is no invented
challenge-close detection or automatic retry. The separate 15-second
script/API-readiness timeout remains. Submission failures retain the
existing form error UX. A retry resets the previous widget and obtains a fresh
token without rendering another widget. Callbacks ignore cancelled/disposed
executions, and success tokens must match the widget's current `getResponse()`
before completing the active attempt. There is no
automatic POST replay after a failed or ambiguous response. Google's tokens
expire after two minutes and can be verified only once; this token restriction
does not impose a two-minute limit on solving a challenge.

The adapter releases the submission lock on the runtime's existing
`requestSuccess`/`requestFailure` events matched to the actual submit POST. This
also handles authored custom success/error callbacks without treating an
unrelated service request as form completion. Custom handlers and the existing
transport remain unchanged.

Diagnostics use the form model's existing logger (`?log=debug`, `warn`, `error`
or `off`). Debug logs cover acquisition, token handoff and request completion;
warnings cover validation blocks, duplicate attempts and expiration; errors
cover loading/acquisition/submission failures. Tokens, keys and form data are
not logged.

The runtime still exports
`submitMetadata.captchaInfo[actualQualifiedName] = rawToken` and uses the
existing REST transport. Widget IDs and verification secrets are not submitted.
Direct arbitrary model `Submit` dispatches and WebMCP are outside this browser
entry-point integration; no universal runtime interception was added.
Enterprise/v3 loading and action behavior remain unchanged. Sheet forms select
the provider by configured version too, but never bind the AEM model coordinator:
their existing DOM validation and JSON transport still call `captcha.getToken()`
and send `data["g-recaptcha-response"]`. Sheet reset/replacement preserves that
separation; AEM forms continue to send qualified-name CAPTCHA metadata.

### Authoring and deployment

The EDS CAPTCHA creation template persists `required=true` and
`recaptchaSize=invisible`; it does not expose a display-size selector.
Template changes do not migrate existing components: align existing CAPTCHA
nodes to those properties, select a **classic v2 Invisible** cloud configuration,
and republish. A checkbox, v3 or Enterprise site key is not a v2 Invisible key.
Authorize the actual preview/publish/custom hostnames in Google's key settings;
keep the corresponding verification secret in AEM's server-side configuration.

Deploy the compatible Core Component exporter and EDS client together, then
republish affected forms and account for cached JSON/client assets. Published
JSON must export v2 configuration and Invisible display metadata for the
authored-rule token hook. The EDS template alone cannot make an older exporter
compatible. Existing REST verification is reused without changing its payload
contract. Mocked tests do not establish Google challenge or deployed AEM
verification behavior; confirm both in a live browser with the intended key,
domains and published configuration.

Google references:
[Invisible v2 API and callbacks](https://developers.google.com/recaptcha/docs/invisible),
[asynchronous loading](https://developers.google.com/recaptcha/docs/loading), and
[server verification and token restrictions](https://developers.google.com/recaptcha/docs/verify).

## Form Model Class Hierarchy

```
Scriptable
  └── Container
        ├── Form          — Root form node. Manages submission, data import/export, event queue, validation.
        └── (panels)      — Fieldsets, repeatable panels, wizard steps, accordions.
  └── Field               — Individual form inputs
        ├── FileObject     — File upload fields
        ├── Captcha        — CAPTCHA fields
        └── (checkboxes, radios, dropdowns — all use Field)
```

**Scriptable** provides rule evaluation capabilities.
**Container** provides child management (items, add/remove for repeatables).

## Factory Functions

### createFormInstance(formDef, callback, logLevel)

Creates a new form model from a form definition.

- **Used in:** RuleEngineWorker.js (worker thread), rules/index.js (no-worker fallback)
- **Returns:** Form instance with full rule evaluation capabilities

### restoreFormInstance(formDef, data, options)

Recreates a form instance from serialized state.

- **Used in:** rules/index.js (main thread restoration via `loadRuleEngine`)
- **Purpose:** Cheaper than re-evaluating. Call `getState(true)` to serialize full model for later restore.

## Event System

### Event Types

| Event | Trigger | Payload |
|-------|---------|---------|
| fieldChanged | Field property changes | { field, changes: [{propertyName, currentValue, prevValue}] } |
| change | Form property changes | { changes: [{propertyName, currentValue}] } |
| submitSuccess | Successful submission | Submission response |
| submitFailure | Failed submission | Error details |
| submitError | Submission error | Error object |
| valid | Field becomes valid | Field model |
| invalid | Field becomes invalid | Field model |

### EventQueue

- Queues events during rule evaluation
- Cycle detection (MAX_EVENT_CYCLE_COUNT=10)
- Processes events in order after evaluation completes

### Subscription Pattern

```javascript
form.subscribe((event) => {
  const { payload } = event;
  // Handle event
}, 'fieldChanged');
```

**Used in:**
- RuleEngineWorker.js (worker thread subscriptions)
- rules/index.js (main thread subscriptions in `loadRuleEngine`)

## Rule Evaluation

### Dependency Tracking
When a rule reads field A, A is recorded as a dependency.

### Auto-trigger
When field A changes, dependent rules automatically re-evaluate.

### Execution Context
Rules execute in a worker thread (if available), isolating expensive calculations from the main UI thread.

### Result Propagation
Changed properties → fieldChanged events → relayed to main thread via `applyFieldChanges` → DOM updates.

## Custom Functions

### Registration Flow (functionRegistration.js)

1. Import OOTB functions from `rules/functions.js`
2. Import custom functions from path if set
3. Call `registerFunctions()` from afb-runtime

### Preloading (functionRegistration.js)

Modulepreload links are inserted early in `initAdaptiveForm` to ensure scripts are cached before both main and worker threads import them.

### How to Add Custom Functions

1. Create or edit file at `customFunctionsPath` (specified in form JSON)
2. Export named functions from the file
3. Functions are auto-registered on form initialization
4. Functions work in both worker and main thread contexts

## Document-Based Forms

`rules-doc/` provides a separate code path for document-based forms (e.g., from spreadsheets).

- **No worker thread:** All evaluation happens on the main thread
- **Loaded from:** form.js `decorate()` document path
- **Isolated:** Changes to `rules/` do not affect `rules-doc/` and vice versa

## Key Files Reference

| File | Purpose |
|------|---------|
| rules/model/afb-runtime.js | **DO NOT EDIT.** Core form model, rule evaluation, factory functions. |
| rules/model/afb-events.js | **DO NOT EDIT.** Event queue, cycle detection. |
| rules/RuleEngineWorker.js | Worker thread entry point. Creates form, subscribes to events, posts messages to main. |
| rules/index.js | Main thread controller. Spawns worker, handles restore flow, applies field changes to DOM. |
| rules/functionRegistration.js | Preloads and registers OOTB + custom functions in both threads. |
| rules/functions.js | **DO NOT EDIT.** OOTB custom functions from @aemforms/af-custom-functions. |

## Related Documentation

- [architecture.md](architecture.md) — MVC pattern and initialization flow
- [worker-sync-protocol.md](worker-sync-protocol.md) — Worker message protocol details
- [form-block-components.md](form-block-components.md) — Component rendering and view updates
