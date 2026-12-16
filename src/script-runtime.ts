import { isValidPropertyName, sanitizeViewHtml, scopeCss, type ScriptPermission, type ViewSpec } from './schema';
import { errorText } from './shared';

export const MAX_SCRIPT_NOTE_VALUE_BYTES = 10000;
export const MAX_SCRIPT_STORAGE_VALUE_BYTES = 16384;
export const MAX_SCRIPT_NOTIFY_LENGTH = 500;
export const MAX_SCRIPT_STORAGE_KEYS = 50;

const STORAGE_KEY_RE = /^[A-Za-z0-9_.-]{1,100}$/;
const MAX_IFRAME_HEIGHT = 20000;

const THEME_VARIABLES = [
  '--background-primary',
  '--background-primary-alt',
  '--background-secondary',
  '--background-secondary-alt',
  '--background-modifier-border',
  '--background-modifier-border-hover',
  '--background-modifier-border-focus',
  '--background-modifier-form-field',
  '--background-modifier-hover',
  '--background-modifier-active-hover',
  '--background-modifier-error',
  '--background-modifier-success',
  '--background-modifier-warning',
  '--text-normal',
  '--text-muted',
  '--text-faint',
  '--text-on-accent',
  '--text-accent',
  '--text-accent-hover',
  '--text-error',
  '--text-success',
  '--text-warning',
  '--interactive-normal',
  '--interactive-hover',
  '--interactive-accent',
  '--interactive-accent-hover',
  '--font-text',
  '--font-interface',
  '--font-monospace',
  '--font-text-size',
  '--font-ui-medium',
  '--font-ui-small',
  '--font-ui-smaller',
  '--font-smaller',
  '--font-smallest',
  '--font-larger',
  '--line-height-tight',
  '--line-height-normal',
  '--radius-s',
  '--radius-m',
  '--radius-l',
  '--radius-xl',
  '--shadow-s',
  '--shadow-m',
  '--shadow-l',
  '--input-height',
  '--clickable-icon-radius'
];

export interface ScriptCallContext {
  permissions: ScriptPermission[];
  readNote(): Record<string, unknown>;
  writeNote(key: string, value: unknown): Promise<boolean>;
  readStorage(key: string): Promise<unknown>;
  writeStorage(key: string, value: unknown): Promise<void>;
  fetchSource(sourceName: string, params?: Record<string, unknown>): Promise<Record<string, unknown>>;
  notify(message: string): void;
}

export interface ScriptSandboxHost {
  doc: Document;
  container: HTMLElement;
  view: ViewSpec;
  title: string;
  themeElement: HTMLElement;
  permissions: ScriptPermission[];
  readNote(): Record<string, unknown>;
  writeNote(key: string, value: unknown): Promise<boolean>;
  readStorage(key: string): Promise<unknown>;
  writeStorage(key: string, value: unknown): Promise<void>;
  fetchSource(sourceName: string, params?: Record<string, unknown>): Promise<Record<string, unknown>>;
  notify(message: string): void;
  onError(message: string): void;
}

export function isScriptStorageKey(value: unknown): value is string {
  return typeof value === 'string' && STORAGE_KEY_RE.test(value) &&
    value !== '__proto__' && value !== 'prototype' && value !== 'constructor';
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function hasPermission(context: ScriptCallContext, permission: ScriptPermission): boolean {
  return context.permissions.includes(permission);
}

function requirePermission(context: ScriptCallContext, permission: ScriptPermission) {
  if (!hasPermission(context, permission)) {
    throw new Error(`Permission "${permission}" is not declared in module permissions.`);
  }
}

function requirePropertyKey(value: unknown): string {
  if (typeof value !== 'string' || !isValidPropertyName(value)) {
    throw new Error('Note property names may contain only letters, numbers, "_" or "-".');
  }
  return value;
}

function sanitizeJsonValue(value: unknown, maxBytes: number): unknown {
  let json: string | undefined;
  try {
    json = JSON.stringify(value);
  } catch {
    throw new Error('Value must be JSON-serializable.');
  }
  if (json === undefined) throw new Error('Value must be JSON-serializable.');
  if (json.length > maxBytes) throw new Error(`Value is larger than ${maxBytes} bytes.`);
  return JSON.parse(json);
}

export async function executeScriptCall(context: ScriptCallContext, method: string, args: unknown[]): Promise<unknown> {
  if (method === 'note.get') {
    requirePermission(context, 'note.read');
    const key = requirePropertyKey(args[0]);
    const values = context.readNote();
    const value = Object.prototype.hasOwnProperty.call(values, key) ? values[key] : undefined;
    return value === undefined ? null : value;
  }
  if (method === 'note.set') {
    requirePermission(context, 'note.write');
    const key = requirePropertyKey(args[0]);
    const value = sanitizeJsonValue(args[1] ?? null, MAX_SCRIPT_NOTE_VALUE_BYTES);
    return await context.writeNote(key, value);
  }
  if (method === 'storage.get') {
    requirePermission(context, 'storage');
    if (!isScriptStorageKey(args[0])) throw new Error('Storage keys may use letters, numbers, "_", "." or "-" and be at most 100 characters.');
    const value = await context.readStorage(args[0]);
    return value === undefined ? null : value;
  }
  if (method === 'storage.set') {
    requirePermission(context, 'storage');
    if (!isScriptStorageKey(args[0])) throw new Error('Storage keys may use letters, numbers, "_", "." or "-" and be at most 100 characters.');
    const value = sanitizeJsonValue(args[1] ?? null, MAX_SCRIPT_STORAGE_VALUE_BYTES);
    await context.writeStorage(args[0], value);
    return true;
  }
  if (method === 'fetch') {
    const sourceName = typeof args[0] === 'string' ? args[0].trim() : '';
    if (!sourceName) throw new Error('fetch requires a declared source name.');
    let params: Record<string, unknown> | undefined;
    if (args[1] !== undefined && args[1] !== null) {
      if (!isPlainRecord(args[1])) throw new Error('fetch params must be an object.');
      params = {};
      for (const [key, value] of Object.entries(args[1])) {
        if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
          throw new Error(`fetch parameter "${key}" must be a string, number, or boolean.`);
        }
        params[key] = value;
      }
    }
    return await context.fetchSource(sourceName, params);
  }
  if (method === 'notify') {
    const message = typeof args[0] === 'string' ? args[0] : String(args[0] ?? '');
    if (message.length > MAX_SCRIPT_NOTIFY_LENGTH) throw new Error(`notify messages are limited to ${MAX_SCRIPT_NOTIFY_LENGTH} characters.`);
    context.notify(message);
    return null;
  }
  throw new Error(`Unknown script API method "${method}".`);
}

export function collectThemeCss(doc: Document, element: HTMLElement): string {
  const view = doc.defaultView;
  if (!view || typeof view.getComputedStyle !== 'function') return '';
  let computed: CSSStyleDeclaration;
  try {
    computed = view.getComputedStyle(element);
  } catch {
    return '';
  }
  const entries: string[] = [];
  for (const name of THEME_VARIABLES) {
    const value = computed.getPropertyValue(name).trim();
    if (!value || value.includes('<') || value.includes('>')) continue;
    entries.push(`${name}: ${value};`);
  }
  return entries.length ? `:root { ${entries.join(' ')} }` : '';
}

const BASE_CSS = [
  'html, body { margin: 0; padding: 0; background: transparent; color: var(--text-normal); font-family: var(--font-text, var(--font-interface, sans-serif)); font-size: var(--font-ui-medium, 14px); line-height: var(--line-height-normal, 1.5); }',
  '*, *::before, *::after { box-sizing: border-box; }',
  '.note-modules-view { width: 100%; }'
].join('\n');

const BOOTSTRAP_SCRIPT = String.raw`(function () {
  'use strict';
  var TOKEN = __NM_TOKEN__;
  var pending = new Map();
  var nextId = 1;
  var noteListeners = [];
  function post(message) {
    message.__noteModules = true;
    message.token = TOKEN;
    window.parent.postMessage(message, '*');
  }
  function call(method, args) {
    return new Promise(function (resolve, reject) {
      var id = nextId++;
      pending.set(id, { resolve: resolve, reject: reject });
      post({ type: 'call', id: id, method: method, args: args });
    });
  }
  function report(message) {
    post({ type: 'error', message: String(message) });
  }
  var api = {
    note: {
      get: function (key) { return call('note.get', [key]); },
      set: function (key, value) { return call('note.set', [key, value]); },
      onChange: function (listener) {
        if (typeof listener !== 'function') throw new TypeError('noteModules.note.onChange expects a function');
        noteListeners.push(listener);
        return function () {
          var index = noteListeners.indexOf(listener);
          if (index >= 0) noteListeners.splice(index, 1);
        };
      }
    },
    storage: {
      get: function (key) { return call('storage.get', [key]); },
      set: function (key, value) { return call('storage.set', [key, value]); }
    },
    fetch: function (sourceName, params) { return call('fetch', [sourceName, params]); },
    notify: function (message) { return call('notify', [String(message)]); }
  };
  try {
    Object.defineProperty(window, 'noteModules', { value: api, configurable: false, writable: false });
  } catch (error) {
    window.noteModules = api;
  }
  window.addEventListener('message', function (event) {
    var data = event.data;
    if (!data || data.__noteModules !== true || data.token !== TOKEN) return;
    if (data.type === 'result') {
      var entry = pending.get(data.id);
      if (!entry) return;
      pending.delete(data.id);
      if (data.ok) entry.resolve(data.value);
      else entry.reject(new Error(data.error || 'Request failed'));
      return;
    }
    if (data.type === 'note') {
      for (var index = 0; index < noteListeners.length; index++) {
        try { noteListeners[index](data.values); } catch (error) { report(error && error.message ? error.message : error); }
      }
    }
  });
  window.addEventListener('error', function (event) {
    report(event && event.message ? event.message : 'Script error');
  });
  window.addEventListener('unhandledrejection', function (event) {
    var reason = event ? event.reason : 'Unhandled rejection';
    report(reason && reason.message ? reason.message : reason);
  });
  function sendHeight() {
    try {
      var body = document.body;
      var root = document.documentElement;
      var bodyHeight = body ? Math.max(body.scrollHeight, body.offsetHeight) : 0;
      var height = bodyHeight > 0 ? bodyHeight : (root ? root.scrollHeight : 0);
      post({ type: 'resize', height: height + 2 });
    } catch (error) {
      /* Ignore measurement failures. */
    }
  }
  if (typeof ResizeObserver !== 'undefined') {
    try {
      var observer = new ResizeObserver(sendHeight);
      observer.observe(document.documentElement);
      if (document.body) observer.observe(document.body);
    } catch (error) {
      /* Fall back to load and timer measurements. */
    }
  }
  window.addEventListener('resize', sendHeight);
  window.addEventListener('load', sendHeight);
  setTimeout(sendHeight, 0);
  setTimeout(sendHeight, 100);
})();`;

function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeStyleText(value: string): string {
  return value.replace(/<\/style/gi, '<\\/style');
}

function escapeScriptText(value: string): string {
  return value.replace(/<\/script/gi, '<\\/script');
}

export interface ScriptDocumentOptions {
  view: ViewSpec;
  scope: string;
  token: string;
  themeCss?: string;
}

export function buildScriptDocument(options: ScriptDocumentOptions): string {
  const { view, token } = options;
  const policy = [
    "default-src 'none'",
    `script-src 'nonce-${token}'`,
    "style-src 'unsafe-inline'",
    "img-src data:",
    "font-src data:",
    "connect-src 'none'",
    "media-src 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "form-action 'none'",
    "base-uri 'none'"
  ].join('; ');
  const scopedCss = view.css && view.css.trim() ? scopeCss(view.css, `.note-modules-view.${options.scope}`) : '';
  const styleText = [BASE_CSS, options.themeCss ?? '', scopedCss].filter(Boolean).join('\n');
  const bootstrap = BOOTSTRAP_SCRIPT.replace('__NM_TOKEN__', JSON.stringify(token));
  const bodyClass = `note-modules-view ${options.scope}`;
  return [
    '<!doctype html>',
    '<html>',
    '<head>',
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(policy)}">`,
    `<style>${escapeStyleText(styleText)}</style>`,
    '</head>',
    '<body>',
    `<div class="${escapeAttribute(bodyClass)}">${sanitizeViewHtml(view.html, { allowIds: true })}</div>`,
    `<script nonce="${escapeAttribute(token)}">${escapeScriptText(bootstrap)}</script>`,
    `<script nonce="${escapeAttribute(token)}">${escapeScriptText(view.script ?? '')}</script>`,
    '</body>',
    '</html>'
  ].join('\n');
}

function createToken(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(24);
  const cryptoApi = typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function' ? crypto : null;
  if (cryptoApi) {
    cryptoApi.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index++) bytes[index] = Math.floor(Math.random() * 256);
  }
  let token = '';
  for (const byte of bytes) token += alphabet[byte % alphabet.length];
  return token;
}

function cloneJson(value: unknown): unknown {
  try {
    const text = JSON.stringify(value);
    return text === undefined ? null : JSON.parse(text);
  } catch {
    return null;
  }
}

export default class ScriptSandbox {
  private iframe: HTMLIFrameElement | null = null;
  private listenerWindow: Window | null = null;
  private token: string;
  private lastHeight = -1;
  private disposed = false;

  constructor(private readonly host: ScriptSandboxHost) {
    this.token = createToken();
  }

  mount() {
    const iframe = this.host.doc.createElement('iframe');
    this.iframe = iframe;
    iframe.className = 'note-modules-script-frame';
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('referrerpolicy', 'no-referrer');
    iframe.setAttribute('title', this.host.title);
    iframe.setCssStyles({ width: '100%', height: '120px', border: '0', display: 'block' });
    this.host.container.appendChild(iframe);
    const view = this.host.doc.defaultView;
    if (view && typeof view.addEventListener === 'function') {
      view.addEventListener('message', this.handleMessage);
      this.listenerWindow = view;
    }
    const scope = `note-modules-scope-${this.token.slice(0, 8)}`;
    const themeCss = collectThemeCss(this.host.doc, this.host.themeElement);
    iframe.srcdoc = buildScriptDocument({ view: this.host.view, scope, token: this.token, themeCss });
  }

  destroy() {
    if (this.disposed) return;
    this.disposed = true;
    if (this.listenerWindow && typeof this.listenerWindow.removeEventListener === 'function') {
      this.listenerWindow.removeEventListener('message', this.handleMessage);
    }
    this.listenerWindow = null;
    this.iframe?.remove();
    this.iframe = null;
  }

  pushNote(values: Record<string, unknown>) {
    if (!this.host.permissions.includes('note.read')) return;
    const cloned: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(values)) cloned[key] = cloneJson(value);
    this.send({ type: 'note', values: cloned });
  }

  private send(message: Record<string, unknown>) {
    if (this.disposed) return;
    const target = this.iframe?.contentWindow as (Window & { postMessage?: (message: unknown, targetOrigin: string) => void }) | null;
    if (!target || typeof target.postMessage !== 'function') return;
    try {
      target.postMessage({ __noteModules: true, token: this.token, ...message }, '*');
    } catch {
      /* Ignore frames that are already detached. */
    }
  }

  private readonly handleMessage = (event: MessageEvent) => {
    if (this.disposed || !this.iframe) return;
    if (event.source !== this.iframe.contentWindow) return;
    const raw: unknown = event.data;
    if (!raw || typeof raw !== 'object') return;
    const data = raw as Record<string, unknown>;
    if (data.__noteModules !== true || data.token !== this.token) return;
    if (data.type === 'resize') {
      const height = Number(data.height);
      if (Number.isFinite(height)) this.setHeight(height);
      return;
    }
    if (data.type === 'error') {
      this.host.onError(typeof data.message === 'string' && data.message ? data.message : 'Script error');
      return;
    }
    if (data.type === 'call') {
      const id = data.id;
      if (typeof id !== 'number' || !Number.isFinite(id)) return;
      const method = typeof data.method === 'string' ? data.method : '';
      const args = Array.isArray(data.args) ? data.args : [];
      void this.handleCall(id, method, args);
    }
  };

  private async handleCall(id: number, method: string, args: unknown[]) {
    try {
      const value = await executeScriptCall({
        permissions: this.host.permissions,
        readNote: () => this.host.readNote(),
        writeNote: (key, value) => this.host.writeNote(key, value),
        readStorage: key => this.host.readStorage(key),
        writeStorage: (key, value) => this.host.writeStorage(key, value),
        fetchSource: (sourceName, params) => this.host.fetchSource(sourceName, params),
        notify: message => this.host.notify(message)
      }, method, args);
      this.send({ type: 'result', id, ok: true, value: value === undefined ? null : value });
    } catch (error) {
      this.send({ type: 'result', id, ok: false, error: errorText(error) });
    }
  }

  private setHeight(height: number) {
    const clamped = Math.max(8, Math.min(MAX_IFRAME_HEIGHT, Math.ceil(height)));
    if (clamped === this.lastHeight) return;
    this.lastHeight = clamped;
    this.iframe?.setCssStyles({ height: `${clamped}px` });
  }
}
