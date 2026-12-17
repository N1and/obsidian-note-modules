---
name: note-modules
description: Turn an Obsidian user's plain-language request for a small interactive note workflow into a Agent Widgets module, including reading and editing existing modules in the vault's `.note-modules` folder. Use whenever they want a note-native checklist, form, progress view, timer, styled card, weather panel, state machine, Pomodoro or other small workflow widget, or want to view, simplify, or extend an existing module. Modules are saved as `.note-modules/<id>.json` with HTML and CSS plus either declarative `data-*` bindings or an optional sandboxed `view.script`; never put `<script>` tags or event handler attributes in `view.html`.
---

# Agent Widgets Module Authoring

The user only describes the outcome they want. You turn that request into a reusable module definition that the Agent Widgets plugin validates, sanitizes, renders, and manages automatically. Do not ask the user to design a schema, hand-write JSON, or import anything.

Every module must use `view` (HTML plus optional CSS). The legacy `habits`, `propertyPath`, and `components` fields are removed entirely; module files containing them are treated as invalid. When you encounter such a legacy file, rewrite it using `view` while keeping its `id`, `name`, and other metadata. Modules are loaded only from `.note-modules/*.json`; the plugin's `data.json` stores only API secrets, network approvals, and script storage, not modules. On first load the plugin seeds one example module at `.note-modules/sample-location-weather.json` that shows note-property inputs (`weather_place`, `weather_latitude`, `weather_longitude`) driving a no-key Open-Meteo request, plus a ready-to-try note `Agent Widgets Example.md` with those properties prefilled; use them as references and do not recreate them if the user deleted them.

For simple property bindings, forms, timers, and network panels, use the declarative `data-*` protocol below. When the user asks for custom logic the declarative protocol cannot express (for example a Pomodoro timer that auto-advances between phases, a state machine, computed displays, custom keyboard behavior, or multi-step interactions), put the logic in `view.script` and declare the capabilities it needs in `permissions`. Scripted modules run in an isolated sandbox described under "Scripted modules".

## Authoring steps

1. Understand the goal, choose a concise module name and description, and write the interface as one `view.html` fragment (with optional `view.css` and optional `view.script`).
2. Prefer reusing property names the user explicitly provides. When reading or writing a property whose name the user did not specify, choose a clear top-level YAML property name and briefly mention it in your reply. Do not scan the vault or guess note structure.
3. Produce a JSON object matching the format below. New modules use a unique lowercase ASCII slug ID and set `active` to `true`.
4. Save the module JSON at `.note-modules/<id>.json` relative to the vault root (`.note-modules` is a hidden dot-folder; include hidden folders when listing it): the file must contain only a single JSON object (UTF-8, no code fences or extra prose). Create the folder if it does not exist. When modifying an existing module, keep its original `id` and overwrite the corresponding JSON file; see "Viewing and editing existing modules". The plugin reads and validates that folder automatically, so the user never imports anything in the sidebar.
5. Reply with a short summary: module name, purpose, note properties it reads or writes, external data or script permissions (if any), and the saved path. Do not paste the module JSON by default. Include the complete `json` code block only when the user asks to see the module definition, or when the module uses `view.script` or `externalData` so the user can review what it declares. If the module uses `view.script`, explicitly tell the user that scripts are disabled by default and they must turn on **Settings → Agent Widgets → Allow scripted modules** (Chinese UI: **允许脚本模块**) before the module can run. Do not claim that the plugin has loaded or rendered the module or that you actually clicked through it; only the plugin runtime reads module files. You may explain the plugin's interaction contract: after a successful write, every control bound to the same property immediately shows the new value, and scripted views can subscribe to note changes. Reply in the user's language.

## Presentation layer: HTML and CSS

`view.html` is an HTML fragment inserted inside a module instance, `view.css` is an optional stylesheet, and `view.script` is an optional sandboxed script. In declarative views (no `view.script`), behavior must use the fixed `data-*` protocol below. In scripted views, the script controls behavior through `window.noteModules` and the declarative bindings are not wired automatically (though `data-*` attributes remain available as selectors).

- `view.html` is at most 20000 characters; `view.css` is at most 12000 characters; `view.script` is at most 30000 characters.
- Allowed tags: `div section article header footer main aside nav p span h1-h6 ul ol li dl dt dd label strong em b i u s small mark code pre blockquote kbd sub sup hr br figure figcaption table/thead/tbody/tfoot/tr/th/td details/summary`; form controls `input` (`type` may only be `text`, `number`, `checkbox`, `radio`, `range`), `select/option/optgroup`, `button` (`type="button"`), `progress`, `meter`; and read-only `svg` graphics tags (`svg g path circle rect line polyline polygon ellipse text tspan defs linearGradient radialGradient stop title desc`).
- Forbidden tags: `script`, `style`, `iframe`, `object`, `embed`, `link`, `meta`, `base`, `form`, `img`, `video`, `audio`, `source`, `track`, `canvas`, `template`, `math`, `foreignObject`, `textarea`.
- Forbidden attributes: any `on*` event attribute, `href`, `src`, `xlink:href`, `action`, `formaction`, `srcdoc`. `id` is stripped from declarative views; when `view.script` is present, `id` values matching `[A-Za-z_][A-Za-z0-9_-]{0,63}` are kept so the script can address elements. Allowed: `class`, `title`, `hidden`, `role`, `tabindex`, `aria-*`, `data-*`, safe inline `style`, and each tag's own presentation attributes (such as `min/max/step/placeholder/checked/disabled` on `input`, `max/value` on `progress`, and SVG geometry/color attributes).
- CSS forbids `@import`, `url(...)`, `expression(...)`, `javascript:`, `behavior:`, `position: fixed`. The plugin automatically scopes styles to the current instance (prepending the instance scope to each selector), so write plain CSS like `.card { ... }` without inventing prefixes; do not try to write global `html` or `body` styles. `@media` and `@keyframes` are supported.
- Colors, font sizes, and borders must use Obsidian theme variables so both light and dark themes stay readable; never hard-code light backgrounds or dark text. Common variables: `--background-primary`, `--background-secondary`, `--background-modifier-border`, `--text-normal`, `--text-muted`, `--text-accent`, `--interactive-accent`, `--interactive-accent-hover`, `--radius-m`, `--font-interface`, `--font-monospace`, `--font-smaller`. For scripted views, the plugin copies these common variables and other theme variables into the iframe; use the same variables.
- Do not load external fonts, images, CDNs, or network resources; use inline SVG or plain CSS/Unicode text for icons.
- Layouts must work in a narrow sidebar: prefer `display: flex; flex-wrap: wrap; gap: ...;`, use percentage/fluid widths, and avoid fixed widths above 100%. Every `button` must include `type="button"`.

## Behavior binding protocol (`data-*`)

When state needs to persist, bind elements to a single top-level YAML property of the current note via `data-bind`. Property names may contain only Unicode letters, numbers, `_`, or `-`; no dots, spaces, nested paths, or the removed `propertyPath` field.

### `data-bind`

- Property binding: `data-bind="pages_read"`.
  - `input[type=text]`: reads and writes a string.
  - `input[type=number|range]`: reads and writes a number, preserving the element's `min`/`max`/`step`; out-of-range or invalid values show a Notice and restore the previous value; clearing a number input writes `null`.
  - `input[type=checkbox]`: without `data-item`, reads and writes a boolean (`checked`); with `data-item="pick-books"`, reads and writes membership in a string array.
  - `input[type=radio]`: matches by `value` against the property; selecting it writes that string.
  - `select`: matches each `option` by its `value` (or text if omitted); with `multiple`, reads and writes a string array.
  - `progress` / `meter`: reads a number and displays it clamped to `min`/`max`.
  - Other elements (`span`, `p`, `div`, etc.): display the value as text; arrays are joined with `, `, and `null`/missing values display as empty.
- Network result binding (read-only): `data-bind="net:<sourceName>:<response.path>"`. Only sources and `receives` paths declared in the module's `externalData` can be bound; undeclared targets are ignored. Example: `data-bind="net:Open-Meteo:current.temperature_2m"`.

### `data-action` (on buttons or clickable elements)

- `increment`: `data-target="pages_read"`, optional `data-step="1"` (default 1). Atomically adds to the current frontmatter number; non-numbers count as 0.
- `reset`: `data-target="pages_read"`, writes numeric property to 0.
- `set`: `data-target="done"`, `data-value="true"` (`true`/`false` become booleans, numeric strings become numbers, anything else stays a string).
- `toggle`: `data-target="done"` flips a boolean; with `data-item="pick-books"`, adds or removes that item in the target string array instead.
- `notify`: `data-message="message text"`, only shows a Notice and writes no property.
- `fetch`: `data-source="<sourceName>"`, requests external data as declared.
- `timer-toggle` / `timer-reset`: work with `data-timer-key` to control the matching countdown.

So buttons give visible feedback, pair `increment`, `reset`, `set`, and `toggle` with at least one display element bound to the same property (text, input, progress bar, etc.). Without a visible bound element, the plugin reports the result with a Notice. Failed writes show an error Notice and restore the control's previous value.

### Conditional visibility

- `data-if="property"`: visible when the value is truthy (boolean true, non-empty string, non-empty array), otherwise `display: none`.
- `data-if-not="property"`: the reverse.
- Add `data-if-value="7"` (compares `String(value) === that value` against the displayed text) for exact matching, e.g. `data-if="done" data-if-value="true"`.
- This also works with declared network fields: `data-if="net:Weather:alerts"`.

### Countdown timers

- Display element: `data-timer="1500"` (1 to 86400 seconds), optional `data-timer-key="focus"`; the plugin updates its content to `MM:SS`.
- Control buttons: `data-action="timer-toggle"` and `data-action="timer-reset"`, using the same `data-timer-key` (defaults to `default` when omitted).
- Optional labels: `data-label-start="Start"`, `data-label-pause="Pause"`, `data-label-resume="Resume"`, and `data-message="Timer finished"` (put on the `timer-toggle` button).
- Timers live only inside the current rendered instance and are not written to note properties; reopening or re-rendering the note resets them to the initial duration.

## Scripted modules

Use `view.script` only when the declarative `data-*` protocol cannot express the behavior (for example auto-advancing Pomodoro phases, state machines, computed displays, or custom interactions). A scripted view replaces declarative bindings: `data-bind`, `data-action`, `data-if`, and `data-timer` are not wired automatically, though `data-*` attributes remain available as selectors. **Scripts are disabled by default.** The user must enable **Settings → Agent Widgets → Allow scripted modules** (Chinese UI: **允许脚本模块**); when you generate a scripted module, always tell the user to enable that setting, because until then the plugin shows a disabled notice instead of running the script.

### Permissions

`permissions` is a top-level array that may contain `"note.read"`, `"note.write"`, and `"storage"` (at most these three, no duplicates). It is allowed only when `view.script` is present; a module with `permissions` but no script is rejected. Each script API call fails with an error when its permission is missing:

- `note.read`: `note.get` and `note.onChange`.
- `note.write`: `note.set`.
- `storage`: `storage.get` and `storage.set`.

Network access has no separate permission name: it is controlled by declaring `externalData.sources` and the user's approval dialog. `notify` needs no permission. Omit `permissions` (or use `[]`) when the script only renders UI.

### Sandbox and `window.noteModules` API

The script runs inside a sandboxed `iframe` (`sandbox="allow-scripts"`, opaque origin) with a strict CSP: no network access, no external resources, no Obsidian or Node APIs, and no `localStorage`. The frame exposes only the async `window.noteModules` API, which communicates with the plugin through `postMessage`:

- `await noteModules.note.get('property')`: reads a top-level note property; returns `null` when missing. Property names follow the same rules as `data-bind` (letters, numbers, `_`, `-`; no dots or spaces). Requires `note.read`.
- `await noteModules.note.set('property', value)`: writes a top-level note property. `value` must be JSON-serializable and serialized at most 10000 bytes; resolves to `true`. Requires `note.write`.
- `noteModules.note.onChange(listener)`: calls `listener(values)` with a snapshot of all top-level note properties whenever the note's values change; returns an unsubscribe function. Requires `note.read`.
- `await noteModules.storage.get(key)` / `await noteModules.storage.set(key, value)`: per-module and per-note persistent JSON storage that survives reopening Obsidian (kept in plugin data, not in the note). Requires `storage`. Keys match `[A-Za-z0-9_.-]{1,100}` and cannot be `__proto__`, `prototype`, or `constructor`; values are JSON-serializable and at most 16384 bytes; at most 50 keys per module + note. Use this for timers, phases, rounds, and other state that must survive re-rendering.
- `await noteModules.fetch(sourceName, params?)`: requests a source declared in the module's `externalData` with the same approval dialog, secret handling, 15-second timeout, 100 KB size limit, JSON requirement, and `receives` field filtering as declarative fetches. Returns an object keyed by the source's `receives` paths. `params` is optional; each key must be listed in that source's `sends`, each value must be a string, number, or boolean (max 500 characters), and it overrides the matching `{note.<property>}` value for this request only. Every request still goes through Obsidian's request layer, so the iframe stays offline. `refresh.onOpen` and the manual throttle apply only to declarative views; scripted views call `noteModules.fetch` themselves (for example on startup when every `sends` property is present).
- `await noteModules.notify(message)`: shows an Obsidian Notice; messages are limited to 500 characters.

### Script rules and limits

- Plain browser JavaScript only (no modules, no imports, no build step). Put behavior in `view.script` (at most 30000 characters) as a normal JSON string. Never put `<script>`, inline `on*` handlers, or JavaScript URLs in `view.html`.
- The script executes after the sanitized HTML and the API bootstrap are ready. Address elements with `document.getElementById('...')` (or `querySelector`); `id` values matching `[A-Za-z_][A-Za-z0-9_-]{0,63}` are preserved only in scripted views.
- No `fetch`/`XMLHttpRequest`, `localStorage`, `document.cookie`, `window.parent` access, or external URLs; use `noteModules.fetch` for declared sources and `noteModules.storage` for persistence. Do not use `eval`-based tricks to escape the sandbox.
- Use `setInterval`/`setTimeout` and DOM event listeners inside the script. The plugin measures content height automatically and resizes the iframe; avoid fixed pixel heights and large internal scrolling areas.
- State in memory resets on re-render; restore it from `storage` or note properties on startup when needed. Uncaught errors and unhandled rejections surface once as an error Notice; there is no useful console output for the user.
- Use Obsidian CSS variables for colors and borders, as in declarative views. The plugin copies common theme variables into the iframe.

### Scripted module example

A single-module Pomodoro that switches Focus/Break automatically, persists progress in `storage`, and counts completed focus rounds in a note property:

```js
var phases = [{ name: 'Focus', seconds: 25 * 60 }, { name: 'Break', seconds: 5 * 60 }];
var phaseEl = document.getElementById('phase');
var clockEl = document.getElementById('clock');
var toggleEl = document.getElementById('toggle');
var index = 0;
var remaining = phases[0].seconds;
var running = false;
var timer = null;

function render() {
  phaseEl.textContent = phases[index].name;
  var m = String(Math.floor(remaining / 60)).padStart(2, '0');
  var s = String(remaining % 60).padStart(2, '0');
  clockEl.textContent = m + ':' + s;
  toggleEl.textContent = running ? 'Pause' : (remaining < phases[index].seconds ? 'Resume' : 'Start');
}

function save() {
  noteModules.storage.set('state', { index: index, remaining: remaining }).catch(function () {});
}

function completePhase() {
  if (phases[index].name === 'Focus') {
    noteModules.note.get('pomodoro_done').then(function (done) {
      return noteModules.note.set('pomodoro_done', (Number(done) || 0) + 1);
    }).catch(function () {});
  }
  index = (index + 1) % phases.length;
  remaining = phases[index].seconds;
  running = false;
  clearInterval(timer);
  noteModules.notify(phases[index].name);
  save();
  render();
}

function tick() {
  remaining -= 1;
  if (remaining <= 0) { completePhase(); return; }
  render();
}

toggleEl.addEventListener('click', function () {
  running = !running;
  clearInterval(timer);
  if (running) timer = setInterval(tick, 1000);
  render();
  save();
});

noteModules.storage.get('state').then(function (state) {
  if (state && typeof state.index === 'number' && typeof state.remaining === 'number') {
    index = state.index % phases.length;
    remaining = state.remaining;
  }
  render();
});
```

The matching module metadata uses `"permissions": ["note.read", "note.write", "storage"]`; the HTML defines `id="phase"`, `id="clock"`, and `id="toggle"`; `view.css` styles `.phase`, `.clock`, and the buttons. In your reply, remind the user to enable **Allow scripted modules** before using it.

## External data and network requests

Modules may declare and actually perform HTTPS requests, but declarations must be complete and the user must approve them in a dialog before the first request. All declarations live in `externalData`:

```json
{
  "purpose": "Show the current city weather",
  "sources": [
    {
      "name": "Open-Meteo",
      "endpoint": "https://api.open-meteo.com/v1/forecast",
      "method": "GET",
      "sends": ["latitude", "longitude"],
      "receives": ["current.temperature_2m", "current.weather_code"],
      "params": {
        "latitude": "{note.latitude}",
        "longitude": "{note.longitude}",
        "current": "temperature_2m"
      },
      "auth": null
    }
  ],
  "refresh": { "onOpen": true, "minIntervalSeconds": 300 }
}
```

Rules:

- If no external data is needed, `externalData` must be `null`; without any declaration, `data-action="fetch"` sends no request.
- `sources` holds at most 5 sources. Each source has a unique `name` (1 to 80 characters, no `:`), `endpoint`, `method` (`GET` or `POST`), `sends` (up to 10 property names), and `receives` (1 to 20 response field paths such as `current.temperature_2m`; array indexes like `list.0.value` are supported).
- `endpoint` must be a fixed HTTPS URL without a query string, `#`, or username/password. Do not splice parameters into the endpoint; put all of them in `params`.
- `params` has at most 10 entries, keys matching `[A-Za-z0-9_.-]`, values as strings (max 500). Use `{note.<property>}` to reference a top-level note property; every referenced property must be listed in `sends`, and every property in `sends` must appear at least once in `params`. Static values can be mixed in (e.g. `"current": "temperature_2m"`). When `sends` is empty, all params must be static.
- `GET` params are URL-encoded into the query string; `POST` params are serialized as a JSON request body (`Content-Type: application/json`).
- `refresh` is optional: `onOpen` (boolean; request each declared source once automatically when an instance opens; if a source is not approved yet, the approval dialog opens at that point) and `minIntervalSeconds` (integer, 30 to 86400, default 300). Two requests from the same instance to the same source must be at least that far apart; manual refreshes that come too soon are throttled with a Notice telling the user how long to wait.
- `auth` is optional and supports only `{ "type": "header", "name": "Authorization", "secretRef": "weather-key", "prefix": "Bearer " }`. `name` cannot be reserved headers like `Cookie`, `Host`, or `Origin`; `secretRef` matches `[a-z0-9-]{1,64}`. The actual secret is entered by the user in plugin settings and must never go into module JSON, your reply, or the note.
- Requests use Obsidian's `requestUrl` API with a 15-second timeout and reject responses larger than 100 KB. The target API must return JSON; CORS configuration is not required because requests go through Obsidian.
- Only fields listed in `receives` are read and exposed to `data-bind="net:..."`; all other response fields are discarded.
- Before the first request, the plugin shows a confirmation dialog with the purpose, the full actual request URL (including filled-in parameter values), the request body, and the fields being sent. Approval is remembered per "module ID + source"; changing the endpoint or method requires re-approval, and the user can revoke approval in plugin settings.
- When a source needs a secret the user has not filled in yet, the plugin tells them to enter the matching `secretRef` under **Settings → Agent Widgets → API secrets** and sends no request.
- In your reply to the user, always state which domain receives which properties (`sends`), which response fields are read (`receives`), and whether requests run automatically (`refresh.onOpen`). Do not claim a third-party API is guaranteed to work.
- Prefer public APIs that need no secret; when a secret is required, name the service and the setup steps instead of inventing a key. For example, Open-Meteo (`https://api.open-meteo.com/v1/forecast`) needs no API key: with city coordinates as static `params`, set `sends` to `[]`; when coordinates come from note properties, use `{note.<property>}` and list those properties in `sends`.
- Parameters can read top-level properties from the current note: `{note.<property>}` may reference only properties listed in that source's `sends`, and every property in `sends` must appear at least once in `params`. Referenced properties do not need to be displayed in `view` with `data-bind`. After those properties change, the plugin debounces briefly and automatically re-requests the source, then refreshes `data-bind="net:..."` displays:
  - Property-change automatic refresh happens only for already approved sources; for unapproved sources it is skipped without a dialog, and the user approves by clicking the `fetch` button once. (`refresh.onOpen` is different: it requests on open and shows the approval dialog if needed.)
  - A request is sent automatically only when the new parameterized URL differs from the last successful request; if it is the same, it is skipped. New URLs triggered by property changes are not subject to the manual `minIntervalSeconds` throttle; manual refresh clicks are still throttled.
  - When any referenced property is missing, `null`, or an empty string, no automatic request is sent and previously displayed field values for that source are cleared.
  - Responses from stale or concurrent requests are ignored; only the latest request's result is applied.
- Location linkage example: note top-level properties hold `weather_place: Shanghai`, `weather_latitude: 31.2304`, and `weather_longitude: 121.4737`; the module binds `weather_place` to a heading and lists `weather_latitude` / `weather_longitude` in `sends` and `params`. When the user edits the coordinates to Beijing, the plugin updates to Beijing weather without clicking the refresh button.
- One source request currently cannot chain a geocoding call into a second weather call. For city-name input, ask the user to provide coordinate properties or pick a single HTTPS API that accepts the city-name query parameter (still declared).

## Viewing and editing existing modules

When the user explicitly asks to view, modify, simplify, or extend an existing module (including copies made from the plugin sidebar), you may read module JSON under the vault root's `.note-modules/` folder; there is no need to search other notes or the whole vault. The user may also have adjusted network requests in **Settings → Agent Widgets**; always treat the module JSON's current contents as truth and do not overwrite it from remembered older declarations.

1. List `.note-modules/*.json` and read candidates; identify the target using the name, purpose, content differences, or modification time the user mentioned. When several modules have the same or very similar names (e.g. the original and a `(copy)` duplicate), describe each candidate's name, `id`, and key differences and ask the user to confirm before editing; never assume the original module should change.
2. Keep the target file's `id`, saved path, and all untouched fields: preserve `schemaVersion`, `name`, `description`, `active`, `externalData`, `view.html`, `view.css`, `view.script`, `permissions`, and unrelated bindings. Only add, remove, or change what the user asked for; for example, to remove a countdown, delete the `data-timer` element and its related buttons and clean up bindings no longer used. If the `description` mentions a feature that was removed or changed, update the description and mention it in your reply.
3. Do not create a second module file just to edit, do not rename the file, do not overwrite the original module at the same time, and do not apply edits meant for a copy to the original. Unless the user explicitly asks to delete the whole module, overwrite only the target JSON file; for module deletion, direct the user to the plugin sidebar (which asks whether to also remove matching instance blocks from notes). For name-only or description-only changes, you may suggest the user use the sidebar's Edit button; edit the module file yourself when the interface or bindings need to change.
4. Write back the complete module JSON (UTF-8 single object, no code fences), and self-check that `view.html` / `view.css` satisfy the allowlists and `externalData` follows the declaration rules. If removing content leaves `view.html` empty, explain that a module needs at least visible content and ask whether to delete the module or keep placeholder content.
5. Legacy-format modules (containing `habits`, `propertyPath`, or `components`) are no longer supported and the plugin lists them as invalid files. When the user asks to modify such a file, rewrite it with an equivalent `view` interface and overwrite the original file (keeping the original `id`, `name`, `description`, and other metadata); for example, replace an old habit checklist with `data-bind` plus `data-item` checkboxes and progress text.
6. In your reply, state which module you changed (name, `id`, file path) and exactly what changed; do not claim you verified the rendering in Obsidian. The plugin watches module files and automatically refreshes already-inserted instances, so no re-dragging is needed.

## Security boundaries

- Produce JSON data only. Modules may contain declarative HTML/CSS with the fixed `data-*` binding protocol, or, when declarative bindings cannot express the behavior, an optional sandboxed `view.script` with matching `permissions`; never put `<script>`, `on*` event handler attributes, `<style>`, `<iframe>`, external resource URLs, plugin code, or shell commands in `view.html`.
- Deliver module definitions only via `.note-modules/<id>.json`; do not edit `.obsidian/plugins/note-modules/data.json`, plugin files, or note files. Only the plugin runtime performs property writes and approved network requests; scripts cannot access Obsidian, the vault, the network, or the note except through the documented `noteModules` API and declared permissions.
- Apart from reading module JSON under `.note-modules/` when viewing or editing existing modules, do not search the vault, read notes, or inspect frontmatter unless the user explicitly selects a note or property context and asks for it. Write only the target module file; do not modify other files.
- Never write API secrets, passwords, tokens, or personal sensitive information into module JSON; when needed, have the user enter them in plugin settings.
- If a request exceeds what HTML/CSS, `data-*`, and the sandboxed `view.script` API can express (for example invoking Obsidian commands, local file access, arbitrary network endpoints, or background work outside the rendered instance), explain the limitation instead of pretending to support it.

## JSON format

Every module must include the following fields and provide a `view`:

```json
{
  "schemaVersion": 1,
  "id": "reading-focus-daily-30",
  "name": "Reading focus",
  "description": "Track daily pages read and complete a pre-reading checklist.",
  "view": {
    "html": "<div class=\"card\"><h3>Today's reading</h3><p class=\"pages\"><strong data-bind=\"pages_read\">0</strong> / 30 pages</p><progress data-bind=\"pages_read\" max=\"30\"></progress><div class=\"row\"><button type=\"button\" data-action=\"increment\" data-target=\"pages_read\" data-step=\"1\">Add 1 page</button><button type=\"button\" data-action=\"reset\" data-target=\"pages_read\">Reset</button></div><label><input type=\"checkbox\" data-bind=\"reading_preflight\" data-item=\"pick-books\"> Pick a book</label><label><input type=\"checkbox\" data-bind=\"reading_preflight\" data-item=\"silence-notifications\"> Silence notifications</label><p class=\"timer\"><span data-timer=\"1500\" data-timer-key=\"focus\"></span></p><div class=\"row\"><button type=\"button\" data-action=\"timer-toggle\" data-timer-key=\"focus\" data-label-start=\"Start focus\" data-label-pause=\"Pause\" data-label-resume=\"Resume\" data-message=\"Focus finished\">Start focus</button><button type=\"button\" data-action=\"timer-reset\" data-timer-key=\"focus\">Reset timer</button></div></div>",
    "css": ".card { display: flex; flex-direction: column; gap: 8px; padding: 12px; border: 1px solid var(--background-modifier-border); border-radius: var(--radius-m); } .card h3 { margin: 0; color: var(--text-normal); } .pages { margin: 0; color: var(--text-muted); } .pages strong { font-size: 24px; color: var(--text-accent); } .row { display: flex; flex-wrap: wrap; gap: 8px; } label { display: flex; align-items: center; gap: 6px; color: var(--text-normal); } .timer { font-family: var(--font-monospace); font-size: 24px; margin: 0; color: var(--text-normal); }"
  },
  "active": true,
  "externalData": null
}
```

Weather module view and declaration example (combined into one JSON):

```json
{
  "view": {
    "html": "<div class=\"weather\"><span class=\"temp\" data-bind=\"net:Open-Meteo:current.temperature_2m\"></span><span class=\"unit\">°C</span><button type=\"button\" data-action=\"fetch\" data-source=\"Open-Meteo\">Refresh weather</button></div>",
    "css": ".weather { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; } .temp { font-size: 28px; font-weight: 600; color: var(--text-accent); } .unit { color: var(--text-muted); }"
  },
  "externalData": {
    "purpose": "Show the current city weather",
    "sources": [{
      "name": "Open-Meteo",
      "endpoint": "https://api.open-meteo.com/v1/forecast",
      "method": "GET",
      "sends": ["latitude", "longitude"],
      "receives": ["current.temperature_2m"],
      "params": { "latitude": "{note.latitude}", "longitude": "{note.longitude}", "current": "temperature_2m" },
      "auth": null
    }],
    "refresh": { "onOpen": true, "minIntervalSeconds": 300 }
  }
}
```

Constraints:

- `schemaVersion` is `1`; `id` is 1 to 64 characters matching `^[a-z0-9-]+$`.
- `name` is at most 80 characters; `description` is optional, at most 240 characters.
- `view.html` is non-empty and at most 20000 characters; `view.css` is optional and at most 12000 characters; `view.script` is optional, non-empty when present, and at most 30000 characters.
- `permissions` is optional, only allowed when `view.script` is present, and is an array of unique values from `note.read`, `note.write`, `storage`.
- `externalData` is `null` or an object matching the external data declaration format above.
- `active` is a boolean; new modules use `true`.
- Do not include `habits`, `propertyPath`, or `components` fields, or the module will be treated as invalid.

The plugin validates and sanitizes module files, rejecting definitions with forbidden tags/attributes, risky CSS, invalid property names, undeclared network fields, or oversized content. Declarative views never execute JavaScript; scripted views run only after the user enables **Allow scripted modules** in plugin settings, inside a sandboxed iframe with a strict CSP and explicit permissions. The first network request, whether from a declarative `fetch` action or `noteModules.fetch`, still requires explicit user approval in a dialog.
