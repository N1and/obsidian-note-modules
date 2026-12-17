const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { parseHTML } = require('linkedom');

class TFileStub {
  constructor(filePath) { this.path = filePath; this.basename = path.basename(filePath, path.extname(filePath)); }
}

class PluginStub {
  constructor(app, manifest) { this.app = app; this.manifest = manifest; this._codeBlockProcessors = new Map(); this._settingTabs = []; }
  registerEvent() {}
  registerView(type, factory) { (this._viewFactories ??= new Map()).set(type, factory); }
  addRibbonIcon() {}
  addSettingTab(tab) { this._settingTabs.push(tab); }
  registerMarkdownCodeBlockProcessor(name, callback) { this._codeBlockProcessors.set(name, callback); }
  registerInterval(id) { return id; }
  async loadData() { return this._loadedData; }
  async saveData(data) { this._savedData = data; }
}

class ViewStub {
  constructor(leaf) { this.leaf = leaf; }
  get contentEl() { return this.leaf?.containerEl ?? { empty() {}, createEl() { return {}; } }; }
}

class PluginSettingTabStub {
  constructor(app, plugin) { this.app = app; this.plugin = plugin; this.containerEl = createDomContainer(); }
  display() {}
  hide() {}
}
class MarkdownRenderChildStub { constructor(containerEl) { this.containerEl = containerEl; } registerEvent() {} }
class ModalStub {
  static instances = [];
  constructor(app) { this.app = app; this.contentEl = createElementStub(); ModalStub.instances.push(this); }
  setTitle(title) { this.title = title; }
  open() { this.onOpen?.(); }
  close() { this.closed = true; this.onClose?.(); }
}
class MarkdownViewStub extends ViewStub {}
class SettingComponentStub {
  constructor(kind) {
    this.kind = kind;
    this.value = '';
    this.inputEl = { type: '' };
    this.buttonText = '';
  }
  setPlaceholder() { return this; }
  setValue(value) { this.value = value; return this; }
  onChange(callback) { this.onChangeCallback = callback; return this; }
  setButtonText(text) { this.buttonText = text; return this; }
  setCta() { return this; }
  setDisabled() { return this; }
  onClick(callback) { this.clickCallback = callback; return this; }
  addOptions(options) { this.options = options; return this; }
}
class SettingStub {
  static instances = [];
  constructor(containerEl = null) {
    this.containerEl = containerEl;
    this.settingEl = createElementStub();
    this.infoEl = { remove() {} };
    this.name = '';
    this.desc = '';
    this.components = [];
    SettingStub.instances.push(this);
  }
  setName(name) { this.name = name; return this; }
  setDesc(desc) { this.desc = desc; return this; }
  setHeading() { this.heading = true; return this; }
  setClass(cls) { this.cls = cls; return this; }
  addText(cb) { const component = new SettingComponentStub('text'); cb(component); this.components.push(component); return this; }
  addToggle(cb) { const component = new SettingComponentStub('toggle'); cb(component); this.components.push(component); return this; }
  addDropdown(cb) { const component = new SettingComponentStub('dropdown'); cb(component); this.components.push(component); return this; }
  addButton(cb) { const component = new SettingComponentStub('button'); cb(component); this.components.push(component); return this; }
  addTextArea(cb) { const component = new SettingComponentStub('textarea'); cb(component); this.components.push(component); return this; }
}
class NoticeStub { constructor(message) { (global.__noteModuleNotices ??= []).push(String(message)); } }

const dom = parseHTML('<!doctype html><html><body></body></html>');

function sanitizeHTMLToDomStub(html) {
  const wrapper = dom.document.createElement('div');
  wrapper.innerHTML = html;
  const fragment = dom.document.createDocumentFragment();
  for (const child of Array.from(wrapper.childNodes)) fragment.appendChild(child);
  return fragment;
}

async function requestUrlStub(params) {
  const response = await fetch(params.url, {
    method: params.method ?? 'GET',
    headers: params.headers,
    ...(params.body !== undefined ? { body: params.body } : {})
  });
  const text = await response.text();
  const bytes = new TextEncoder().encode(text);
  const arrayBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return { status: response.status, headers: {}, arrayBuffer, text, json: JSON.parse(text) };
}

const obsidianStub = {
  Plugin: PluginStub,
  ItemView: ViewStub,
  MarkdownRenderChild: MarkdownRenderChildStub,
  MarkdownView: MarkdownViewStub,
  Modal: ModalStub,
  Notice: NoticeStub,
  Setting: SettingStub,
  TFile: TFileStub,
  PluginSettingTab: PluginSettingTabStub,
  requestUrl: requestUrlStub,
  sanitizeHTMLToDom: sanitizeHTMLToDomStub
};

if (typeof global.CustomEvent === 'undefined') {
  global.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}

const domElementProto = Object.getPrototypeOf(dom.document.createElement('div'));
if (!domElementProto.empty) {
  domElementProto.empty = function () { this.innerHTML = ''; };
  domElementProto.addClass = function (...classes) { for (const cls of classes) this.classList.add(cls); };
  domElementProto.createEl = function (tag, options = {}) {
    const el = this.ownerDocument.createElement(tag);
    if (options.text !== undefined) el.textContent = options.text;
    if (options.cls) el.setAttribute('class', options.cls);
    if (options.type) el.setAttribute('type', options.type);
    if (options.attr) for (const [key, value] of Object.entries(options.attr)) el.setAttribute(key, String(value));
    this.appendChild(el);
    return el;
  };
  domElementProto.createDiv = function (options = {}) { return this.createEl('div', options); };
  domElementProto.createSpan = function (options = {}) { return this.createEl('span', options); };
  domElementProto.setCssStyles = function (styles) {
    for (const [name, value] of Object.entries(styles)) {
      if (value !== undefined && value !== null) this.style[name] = value;
    }
  };
  domElementProto.setCssProps = function (props) {
    for (const [name, value] of Object.entries(props)) {
      if (value !== undefined && value !== null) this.style.setProperty(name, value);
    }
  };
}
class CSSStyleSheetStub {
  constructor() { this.cssText = ''; }
  replaceSync(text) { this.cssText = text; }
}
dom.window.CSSStyleSheet = CSSStyleSheetStub;
const unrefInterval = (fn, ms, ...args) => {
  const handle = setInterval(fn, ms, ...args);
  if (handle && typeof handle.unref === 'function') handle.unref();
  return handle;
};
global.window = { setTimeout, clearTimeout, setInterval: unrefInterval, clearInterval };
const documentListeners = new Map();
global.document = {
  addEventListener(type, listener) {
    if (!documentListeners.has(type)) documentListeners.set(type, []);
    documentListeners.get(type).push(listener);
  },
  removeEventListener(type, listener) {
    const listeners = documentListeners.get(type);
    if (!listeners) return;
    const index = listeners.indexOf(listener);
    if (index >= 0) listeners.splice(index, 1);
  },
  dispatchEvent(event) {
    for (const listener of [...(documentListeners.get(event.type) ?? [])]) listener(event);
    return true;
  }
};

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'obsidian') return obsidianStub;
  return originalLoad.apply(this, arguments);
};
const NoteModulesPlugin = require('../work/plugin.cjs').default;
const scriptRuntime = require('../work/script-runtime.cjs');
const ScriptSandbox = scriptRuntime.default;
const { executeScriptCall } = scriptRuntime;
Module._load = originalLoad;

function createElementStub(tag = 'div') {
  return {
    tag, children: [], text: '', textContent: '', style: {}, placeholder: '', value: '', checked: false, rows: 0, attrs: {}, listeners: new Map(),
    empty() { this.children = []; },
    addClass() {},
    createEl(childTag, options = {}) {
      const child = createElementStub(childTag);
      if (options?.text !== undefined) { child.text = options.text; child.textContent = options.text; }
      if (options?.type !== undefined) child.type = options.type;
      if (options?.cls !== undefined) child.cls = options.cls;
      if (options?.attr) Object.assign(child.attrs, options.attr);
      this.children.push(child);
      return child;
    },
    createDiv(options = {}) { return this.createEl('div', options); },
    appendText(text) { this.text += text; this.textContent = this.text; },
    setAttribute(name, value) { this.attrs[name] = value; },
    addEventListener(type, listener) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(listener);
    },
    setCssStyles(styles) {
      for (const [name, value] of Object.entries(styles)) {
        if (value !== undefined && value !== null) this.style[name] = value;
      }
    }
  };
}

function createDomContainer() {
  const doc = dom.document;
  const container = doc.createElement('div');
  container.empty = function () { this.innerHTML = ''; };
  container.addClass = function (...classes) { for (const cls of classes) this.classList.add(cls); };
  container.createEl = function (tag, options = {}) {
    const el = doc.createElement(tag);
    if (options.text !== undefined) el.textContent = options.text;
    if (options.cls) el.setAttribute('class', options.cls);
    if (options.type) el.setAttribute('type', options.type);
    if (options.attr) for (const [key, value] of Object.entries(options.attr)) el.setAttribute(key, String(value));
    this.appendChild(el);
    return el;
  };
  container.createDiv = function (options = {}) { return this.createEl('div', options); };
  container.appendText = function (text) { this.appendChild(doc.createTextNode(text)); };
  return container;
}

function createVault(root) {
  const listeners = new Map();
  const absolute = vaultPath => path.join(root, vaultPath);
  const adapter = {
    async exists(vaultPath) { return fs.existsSync(absolute(vaultPath)); },
    async list(vaultPath) {
      const dir = absolute(vaultPath);
      if (!fs.existsSync(dir)) throw new Error('missing folder');
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      return {
        files: entries.filter(entry => entry.isFile()).map(entry => `${vaultPath}/${entry.name}`),
        folders: entries.filter(entry => entry.isDirectory()).map(entry => `${vaultPath}/${entry.name}`)
      };
    },
    async read(vaultPath) { return fs.readFileSync(absolute(vaultPath), 'utf8'); },
    async stat(vaultPath) {
      const info = fs.statSync(absolute(vaultPath));
      return { type: info.isFile() ? 'file' : 'folder', ctime: info.ctimeMs, mtime: info.mtimeMs, size: info.size };
    },
    async write(vaultPath, data) { fs.mkdirSync(path.dirname(absolute(vaultPath)), { recursive: true }); fs.writeFileSync(absolute(vaultPath), data); },
    async remove(vaultPath) { fs.unlinkSync(absolute(vaultPath)); },
    async mkdir(vaultPath) { fs.mkdirSync(absolute(vaultPath), { recursive: true }); }
  };
  const emit = (event, ...args) => { for (const listener of listeners.get(event) ?? []) listener(...args); };
  const listMarkdown = (dir = root, results = []) => {
    if (!fs.existsSync(dir)) return results;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) listMarkdown(full, results);
      else if (entry.name.toLowerCase().endsWith('.md')) results.push(new TFileStub(path.relative(root, full).split(path.sep).join('/')));
    }
    return results;
  };
  const vault = {
    adapter,
    on(event, listener) { if (!listeners.has(event)) listeners.set(event, []); listeners.get(event).push(listener); return { event, listener }; },
    emit,
    getMarkdownFiles() { return listMarkdown(); },
    getAbstractFileByPath(vaultPath) {
      const target = absolute(vaultPath);
      return fs.existsSync(target) && fs.statSync(target).isFile() ? new TFileStub(vaultPath) : null;
    },
    async cachedRead(file) { return fs.readFileSync(absolute(file.path), 'utf8'); },
    async createFolder(vaultPath) { fs.mkdirSync(absolute(vaultPath), { recursive: true }); emit('create', { path: vaultPath }); },
    async create(vaultPath, data) {
      fs.mkdirSync(path.dirname(absolute(vaultPath)), { recursive: true });
      fs.writeFileSync(absolute(vaultPath), data);
      const file = new TFileStub(vaultPath);
      emit('create', file);
      return file;
    },
    async modify(file, data) { fs.writeFileSync(absolute(file.path), data); emit('modify', file); },
    async process(file, update) {
      const next = update(fs.readFileSync(absolute(file.path), 'utf8'));
      fs.writeFileSync(absolute(file.path), next);
      emit('modify', file);
      return next;
    },
    async delete(file) { fs.unlinkSync(absolute(file.path)); emit('delete', file); }
  };
  return vault;
}

async function waitFor(predicate, label) {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > 1500) throw new Error(`Timed out waiting for ${label}`);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

function createApp(root, frontmatter) {
  const vault = createVault(root);
  const fm = frontmatter;
  const metadataListeners = [];
  const app = {
    vault,
    metadataCache: {
      getFileCache() { return { frontmatter: { ...fm } }; },
      on(event, listener) {
        if (event === 'changed') metadataListeners.push(listener);
        return { event, listener };
      }
    },
    workspace: { on() { return { event: 'test', listener() {} }; }, onLayoutReady() {}, getLeavesOfType() { return []; }, revealLeaf() {} },
    fileManager: {
      async processFrontMatter(file, update) {
        const draft = { ...fm };
        update(draft);
        for (const key of Object.keys(fm)) delete fm[key];
        Object.assign(fm, draft);
      },
      async trashFile(file) {
        return vault.delete(file);
      }
    }
  };
  return { app, vault, frontmatter: fm, emitMetadataChange(filePath = 'note.md') { for (const listener of metadataListeners) listener({ path: filePath }); } };
}

async function createPlugin(root, frontmatter = {}, data = {}) {
  const { app, vault, frontmatter: fm, emitMetadataChange } = createApp(root, frontmatter);
  const plugin = new NoteModulesPlugin(app, { id: 'note-modules' });
  plugin._loadedData = { secrets: {}, consents: {}, sampleModuleSeeded: true, exampleNoteSeeded: true, ...data };
  await plugin.onload();
  return { plugin, vault, frontmatter: fm, emitMetadataChange };
}

function mountModule(plugin, container, moduleId) {
  const processor = plugin._codeBlockProcessors.get('note-module');
  assert.equal(typeof processor, 'function');
  const children = [];
  processor(JSON.stringify({ id: moduleId }), container, {
    docId: 'doc-1',
    sourcePath: 'note.md',
    addChild(child) { children.push(child); child.onload?.(); },
    getSectionInfo() { return { lineStart: 0, lineEnd: 3 }; }
  });
  return children;
}

const readingView = {
  schemaVersion: 1,
  id: 'reading-view',
  name: '阅读专注',
  description: '记录每日阅读页数。',
  view: {
    html: [
      '<div class="card">',
      '<p class="pages"><span class="count" data-bind="pages_read">0</span> / 30</p>',
      '<input class="pages-input" type="number" data-bind="pages_read" min="0" max="30" step="1">',
      '<progress data-bind="pages_read" max="30"></progress>',
      '<button type="button" class="inc" data-action="increment" data-target="pages_read" data-step="1">加 1 页</button>',
      '<button type="button" class="reset" data-action="reset" data-target="pages_read">重置</button>',
      '<input type="checkbox" class="item" data-bind="reading_preflight" data-item="挑好书">',
      '<input type="checkbox" class="done" data-bind="done">',
      '<span class="done-label" data-if="done">已完成</span>',
      '<button type="button" class="toggle" data-action="toggle" data-target="done">切换</button>',
      '<span class="missing-net" data-bind="net:Missing:field"></span>',
      '</div>'
    ].join(''),
    css: '.card { border: 1px solid var(--background-modifier-border); padding: 12px; }'
  },
  active: true,
  externalData: null
};

test('loads modules only from Agent Widgets files and ignores plugin data modules', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-data-'));
  try {
    fs.writeFileSync(path.join(root, 'note.md'), '');
    const { app } = createApp(root, {});
    const plugin = new NoteModulesPlugin(app, { id: 'note-modules' });
    plugin._loadedData = {
      modules: [
        { schemaVersion: 1, id: 'old-habit', name: 'Old habit', habits: ['Read'], propertyPath: 'habits', active: true, externalData: null },
        readingView
      ],
      secrets: {},
      consents: {},
      sampleModuleSeeded: true,
      exampleNoteSeeded: true
    };
    await plugin.onload();
    assert.deepEqual(plugin.modules(), []);
    assert.equal(plugin.moduleById('old-habit'), undefined);
    assert.equal(plugin.moduleById('reading-view'), undefined);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('auto-loads, updates, duplicates and deletes module files in the Agent Widgets folder', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-'));
  try {
    const moduleDir = path.join(root, '.note-modules');
    fs.mkdirSync(moduleDir, { recursive: true });
    fs.writeFileSync(path.join(root, 'note.md'), '');
    fs.writeFileSync(path.join(moduleDir, 'reading-view.json'), JSON.stringify(readingView, null, 2));

    const { plugin, vault } = await createPlugin(root);

    assert.equal(plugin.moduleFileErrors().length, 0);
    assert.equal(plugin.moduleById('reading-view').name, '阅读专注');
    assert.ok(plugin.modules().some(module => module.id === 'reading-view'));

    const loaded = plugin.moduleById('reading-view');
    await plugin.setModuleActive(loaded, false);
    const afterDeactivate = JSON.parse(fs.readFileSync(path.join(moduleDir, 'reading-view.json'), 'utf8'));
    assert.equal(afterDeactivate.active, false);
    await waitFor(() => plugin.moduleById('reading-view').active === false, 'deactivation reload');

    const externalUpdate = { ...readingView, name: '更新后的阅读专注', active: true };
    fs.writeFileSync(path.join(moduleDir, 'reading-view.json'), JSON.stringify(externalUpdate, null, 2));
    vault.emit('modify', new TFileStub('.note-modules/reading-view.json'));
    await waitFor(() => plugin.moduleById('reading-view').name === '更新后的阅读专注', 'external file update');

    const container = createDomContainer();
    mountModule(plugin, container, 'reading-view');
    assert.ok(container.textContent.includes('更新后的阅读专注'));
    assert.equal(container.textContent.includes('This module no longer exists.'), false);

    await plugin.duplicateModule(plugin.moduleById('reading-view'));
    const copies = plugin.modules().filter(module => module.id !== 'reading-view' && module.name.startsWith('更新后的阅读专注'));
    assert.equal(copies.length, 1);
    assert.ok(fs.existsSync(path.join(moduleDir, `${copies[0].id}.json`)));

    fs.writeFileSync(path.join(moduleDir, 'broken-module.json'), '{ broken');
    vault.emit('create', new TFileStub('.note-modules/broken-module.json'));
    await waitFor(() => plugin.moduleFileErrors().length === 1, 'invalid module error');
    assert.match(plugin.moduleFileErrors()[0], /invalid module JSON/);

    const beforeDelete = plugin.moduleById('reading-view');
    await plugin.deleteModule(beforeDelete);
    assert.equal(plugin.moduleById('reading-view'), undefined);
    assert.equal(fs.existsSync(path.join(moduleDir, 'reading-view.json')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('reorders sidebar modules by dragging cards and persists the order', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-order-'));
  try {
    const moduleDir = path.join(root, '.note-modules');
    fs.mkdirSync(moduleDir, { recursive: true });
    fs.writeFileSync(path.join(root, 'note.md'), '');
    const makeModule = (id, name) => ({
      schemaVersion: 1, id, name, description: `${name} module`,
      view: { html: `<p>${name}</p>` }, active: true, externalData: null
    });
    for (const [id, name] of [['alpha', 'Alpha'], ['beta', 'Beta'], ['gamma', 'Gamma']]) {
      fs.writeFileSync(path.join(moduleDir, `${id}.json`), JSON.stringify(makeModule(id, name), null, 2));
    }
    const { plugin } = await createPlugin(root);
    assert.deepEqual(plugin.modules().map(module => module.id), ['alpha', 'beta', 'gamma']);

    const factory = plugin._viewFactories.get('note-modules-manager');
    assert.ok(factory, 'sidebar view factory was registered');
    const container = createDomContainer();
    const view = factory({ containerEl: container });
    view.render();
    const cards = [...container.querySelectorAll('.note-modules-card')];
    assert.equal(cards.length, 3);
    assert.equal(cards.every(card => card.draggable === true), true);

    const dataTransfer = {
      data: {},
      setData(type, value) { this.data[type] = value; },
      getData(type) { return this.data[type] ?? ''; },
      effectAllowed: '', dropEffect: ''
    };
    const makeDragEvent = type => {
      const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
      Object.defineProperty(event, 'clientY', { value: 0 });
      return event;
    };
    cards[2].dispatchEvent(makeDragEvent('dragstart'));
    assert.ok(dataTransfer.data['application/x-note-module'].includes('"gamma"'));
    assert.equal(plugin.moduleDragState?.id, 'gamma');
    cards[0].dispatchEvent(makeDragEvent('dragover'));
    assert.equal(cards[0].classList.contains('note-modules-card-drop-before'), true);
    cards[0].dispatchEvent(makeDragEvent('drop'));
    await waitFor(() => plugin.modules()[0]?.id === 'gamma' &&
      container.querySelector('.note-modules-card strong')?.textContent === 'Gamma', 'sidebar drag reorder');
    assert.deepEqual([...container.querySelectorAll('.note-modules-card strong')].map(el => el.textContent), ['Gamma', 'Alpha', 'Beta']);

    assert.deepEqual(plugin.modules().map(module => module.id), ['gamma', 'alpha', 'beta']);
    assert.deepEqual(plugin._savedData.moduleOrder, ['gamma', 'alpha', 'beta']);

    fs.writeFileSync(path.join(moduleDir, 'delta.json'), JSON.stringify(makeModule('delta', 'Delta'), null, 2));
    const { app } = createApp(root, {});
    const reloaded = new NoteModulesPlugin(app, { id: 'note-modules' });
    reloaded._loadedData = plugin._savedData;
    await reloaded.onload();
    assert.deepEqual(reloaded.modules().map(module => module.id), ['gamma', 'alpha', 'beta', 'delta']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('updates a view module name and description while preserving view markup', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-edit-'));
  try {
    const moduleDir = path.join(root, '.note-modules');
    fs.mkdirSync(moduleDir, { recursive: true });
    fs.writeFileSync(path.join(root, 'note.md'), '');
    fs.writeFileSync(path.join(moduleDir, 'reading-view.json'), JSON.stringify(readingView, null, 2));

    const { plugin } = await createPlugin(root);
    const target = plugin.moduleById('reading-view');
    await plugin.updateModule({ ...target, name: '阅读专注 v2', description: '更新后的描述。' });

    const saved = JSON.parse(fs.readFileSync(path.join(moduleDir, 'reading-view.json'), 'utf8'));
    assert.equal(saved.name, '阅读专注 v2');
    assert.equal(saved.description, '更新后的描述。');
    assert.equal(saved.id, target.id);
    assert.equal(saved.active, target.active);
    assert.deepEqual(saved.view, readingView.view);
    assert.equal(saved.externalData, null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('renders view HTML with scoped CSS and binds form controls, actions and conditions', async () => {
  global.__noteModuleNotices = [];
  const notices = global.__noteModuleNotices;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-view-'));
  try {
    const moduleDir = path.join(root, '.note-modules');
    fs.mkdirSync(moduleDir, { recursive: true });
    fs.writeFileSync(path.join(root, 'note.md'), '');
    fs.writeFileSync(path.join(moduleDir, 'reading-view.json'), JSON.stringify(readingView, null, 2));

    const { plugin, frontmatter } = await createPlugin(root, { pages_read: 2, reading_preflight: [], done: false });
    const container = createDomContainer();
    mountModule(plugin, container, 'reading-view');

    const count = container.querySelector('.count');
    const input = container.querySelector('.pages-input');
    const progress = container.querySelector('progress');
    const doneLabel = container.querySelector('.done-label');
    assert.equal(count.textContent, '2');
    assert.equal(input.value, '2');
    assert.equal(progress.getAttribute('value'), '2');
    assert.equal(doneLabel.style.display, 'none');
    assert.equal(container.querySelector('.missing-net').textContent, '');

    const viewEl = container.querySelector('.note-modules-view');
    assert.ok(viewEl.className.includes('note-modules-scope-'));
    const scope = viewEl.className.split(/\s+/).find(cls => cls.startsWith('note-modules-scope-'));
    assert.equal(container.querySelector('style'), null);
    const sheet = dom.document.adoptedStyleSheets.find(item => item.cssText.includes(`.${scope}`));
    assert.ok(sheet);
    assert.ok(sheet.cssText.includes(' .card {'));

    const click = el => el.dispatchEvent(new dom.window.Event('click'));
    const change = el => el.dispatchEvent(new dom.window.Event('change'));

    click(container.querySelector('.inc'));
    await waitFor(() => frontmatter.pages_read === 3, 'increment click');
    assert.equal(count.textContent, '3');
    assert.equal(input.value, '3');
    assert.equal(progress.getAttribute('value'), '3');

    input.value = '7';
    change(input);
    await waitFor(() => frontmatter.pages_read === 7, 'number change');
    assert.equal(count.textContent, '7');
    assert.equal(progress.getAttribute('value'), '7');

    input.value = '99';
    change(input);
    await waitFor(() => notices.some(message => message.includes('Enter a valid value for pages_read.')), 'invalid number notice');
    assert.equal(frontmatter.pages_read, 7);
    assert.equal(input.value, '7');

    const item = container.querySelector('.item');
    item.checked = true;
    change(item);
    await waitFor(() => Array.isArray(frontmatter.reading_preflight) && frontmatter.reading_preflight.includes('挑好书'), 'item checkbox');
    assert.equal(item.checked, true);
    item.checked = false;
    change(item);
    await waitFor(() => Array.isArray(frontmatter.reading_preflight) && frontmatter.reading_preflight.length === 0, 'item uncheck');

    click(container.querySelector('.toggle'));
    await waitFor(() => frontmatter.done === true, 'toggle boolean');
    assert.equal(doneLabel.style.display, '');
    assert.equal(container.querySelector('.done').checked, true);

    click(container.querySelector('.reset'));
    await waitFor(() => frontmatter.pages_read === 0, 'reset click');
    assert.equal(count.textContent, '0');
    assert.equal(input.value, '0');
    assert.equal(progress.getAttribute('value'), '0');

    const again = createDomContainer();
    mountModule(plugin, again, 'reading-view');
    assert.equal(again.querySelector('.pages-input').value, '0');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

const weatherView = {
  schemaVersion: 1,
  id: 'weather-view',
  name: '天气',
  description: '显示当前城市天气。',
  view: {
    html: '<div class="w"><span class="temp" data-bind="net:Open-Meteo:current.temperature_2m"></span><span class="hidden-field" data-bind="net:Open-Meteo:extra"></span><button type="button" class="fetch" data-action="fetch" data-source="Open-Meteo">刷新</button></div>',
    css: '.w { color: var(--text-normal); }'
  },
  externalData: {
    purpose: '显示当前城市天气',
    sources: [{
      name: 'Open-Meteo',
      endpoint: 'https://api.open-meteo.com/v1/forecast',
      method: 'GET',
      sends: ['latitude', 'longitude'],
      receives: ['current.temperature_2m'],
      params: { latitude: '{note.latitude}', longitude: '{note.longitude}', current: 'temperature_2m' },
      auth: { type: 'header', name: 'Authorization', secretRef: 'weather-key', prefix: 'Bearer ' }
    }],
    refresh: { minIntervalSeconds: 30 }
  },
  active: true
};

test('declared network sources require approval and secrets, bind declared fields, and throttle refreshes', async () => {
  global.__noteModuleNotices = [];
  const notices = global.__noteModuleNotices;
  const originalFetch = global.fetch;
  const fetchCalls = [];
  global.fetch = async (url, options) => {
    fetchCalls.push({ url, options });
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ current: { temperature_2m: 21.5, secret_extra: 'hidden' }, extra: 'hidden' })
    };
  };
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-net-'));
  try {
    const moduleDir = path.join(root, '.note-modules');
    fs.mkdirSync(moduleDir, { recursive: true });
    fs.writeFileSync(path.join(root, 'note.md'), '');
    fs.writeFileSync(path.join(moduleDir, 'weather-view.json'), JSON.stringify(weatherView, null, 2));

    const { plugin } = await createPlugin(root, { latitude: 31.2, longitude: 121.5 });
    const container = createDomContainer();
    mountModule(plugin, container, 'weather-view');
    const temp = container.querySelector('.temp');
    const hidden = container.querySelector('.hidden-field');
    const button = container.querySelector('.fetch');

    const approvalRequests = [];
    let approvalAllowed = false;
    plugin.requestSourceApproval = async (module, source, preview) => {
      approvalRequests.push({ module, source, preview });
      return approvalAllowed;
    };
    const click = () => button.dispatchEvent(new dom.window.Event('click'));

    click();
    await waitFor(() => approvalRequests.length === 1, 'approval request');
    assert.equal(approvalRequests[0].preview.method, 'GET');
    assert.equal(approvalRequests[0].preview.purpose, '显示当前城市天气');
    assert.ok(approvalRequests[0].preview.url.includes('https://api.open-meteo.com/v1/forecast?'));
    assert.ok(approvalRequests[0].preview.url.includes('latitude=31.2'));
    assert.ok(approvalRequests[0].preview.url.includes('longitude=121.5'));
    assert.deepEqual(approvalRequests[0].preview.sends, ['latitude', 'longitude']);
    assert.deepEqual(approvalRequests[0].preview.receives, ['current.temperature_2m']);
    assert.equal(fetchCalls.length, 0);
    assert.equal(temp.textContent, '');
    await waitFor(() => button.disabled === false, 'button re-enabled after denial');

    approvalAllowed = true;
    click();
    await waitFor(() => notices.some(message => message.includes('weather-key')), 'missing secret notice');
    assert.equal(approvalRequests.length, 2);
    assert.equal(fetchCalls.length, 0);
    await waitFor(() => button.disabled === false, 'button re-enabled after missing secret');

    await plugin.setSecret('weather-key', 'test-secret');
    click();
    await waitFor(() => temp.textContent === '21.5', 'bound network temperature');
    assert.equal(hidden.textContent, '');
    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0].url, 'https://api.open-meteo.com/v1/forecast?latitude=31.2&longitude=121.5&current=temperature_2m');
    assert.equal(fetchCalls[0].options.method, 'GET');
    assert.equal(fetchCalls[0].options.headers.Authorization, 'Bearer test-secret');
    assert.equal(fetchCalls[0].options.body, undefined);
    await waitFor(() => button.disabled === false, 'button re-enabled after fetch');

    click();
    await waitFor(() => notices.some(message => /Please wait \d+s before refreshing Open-Meteo again\./.test(message)), 'throttle notice');
    assert.equal(fetchCalls.length, 1);
  } finally {
    global.fetch = originalFetch;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('reads location from note properties and refreshes weather when they change', async () => {
  global.__noteModuleNotices = [];
  const originalFetch = global.fetch;
  const fetchCalls = [];
  global.fetch = async (url) => {
    const requestUrl = String(url);
    fetchCalls.push(requestUrl);
    const latitude = new URL(requestUrl).searchParams.get('latitude');
    const beijing = latitude === '39.9';
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        current: {
          temperature_2m: beijing ? -2.5 : 21.5,
          relative_humidity_2m: beijing ? 35 : 80
        }
      })
    };
  };
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-location-'));
  try {
    const moduleDir = path.join(root, '.note-modules');
    fs.mkdirSync(moduleDir, { recursive: true });
    fs.writeFileSync(path.join(root, 'note.md'), '');
    const locationWeatherView = {
      schemaVersion: 1,
      id: 'location-weather',
      name: '位置天气',
      description: '根据笔记里的经纬度属性显示对应位置的天气。',
      view: {
        html: '<div class="loc"><h3 class="place" data-bind="weather_place"></h3><span class="temp" data-bind="net:Open-Meteo:current.temperature_2m"></span><span class="humidity" data-bind="net:Open-Meteo:current.relative_humidity_2m"></span><button type="button" class="fetch" data-action="fetch" data-source="Open-Meteo">刷新</button></div>',
        css: '.loc { color: var(--text-normal); }'
      },
      externalData: {
        purpose: '按笔记里的经纬度属性显示对应位置的天气',
        sources: [{
          name: 'Open-Meteo',
          endpoint: 'https://api.open-meteo.com/v1/forecast',
          method: 'GET',
          sends: ['weather_latitude', 'weather_longitude'],
          receives: ['current.temperature_2m', 'current.relative_humidity_2m'],
          params: {
            latitude: '{note.weather_latitude}',
            longitude: '{note.weather_longitude}',
            current: 'temperature_2m,relative_humidity_2m'
          },
          auth: null
        }],
        refresh: { onOpen: true, minIntervalSeconds: 300 }
      },
      active: true
    };
    fs.writeFileSync(path.join(moduleDir, 'location-weather.json'), JSON.stringify(locationWeatherView, null, 2));

    const { plugin, frontmatter, emitMetadataChange } = await createPlugin(root, {
      weather_place: '上海',
      weather_latitude: 31.2,
      weather_longitude: 121.5,
      unrelated: 1
    });
    let approvalCount = 0;
    plugin.requestSourceApproval = async (module, source) => {
      approvalCount++;
      await plugin.approveSource(module.id, source);
      return true;
    };

    const container = createDomContainer();
    mountModule(plugin, container, 'location-weather');
    const place = container.querySelector('.place');
    const temp = container.querySelector('.temp');
    const humidity = container.querySelector('.humidity');

    await waitFor(() => temp.textContent === '21.5', 'initial weather from note properties');
    assert.equal(place.textContent, '上海');
    assert.equal(humidity.textContent, '80');
    assert.equal(approvalCount, 1);
    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0], 'https://api.open-meteo.com/v1/forecast?latitude=31.2&longitude=121.5&current=temperature_2m%2Crelative_humidity_2m');

    frontmatter.weather_place = '北京';
    emitMetadataChange();
    await waitFor(() => place.textContent === '北京', 'place label updates from frontmatter');
    await new Promise(resolve => setTimeout(resolve, 350));
    assert.equal(fetchCalls.length, 1);

    frontmatter.weather_latitude = 39.9;
    frontmatter.weather_longitude = 116.4;
    emitMetadataChange();
    await waitFor(() => temp.textContent === '-2.5', 'weather refreshes for new location properties');
    assert.equal(humidity.textContent, '35');
    assert.equal(approvalCount, 1);
    assert.equal(fetchCalls.length, 2);
    assert.equal(fetchCalls[1], 'https://api.open-meteo.com/v1/forecast?latitude=39.9&longitude=116.4&current=temperature_2m%2Crelative_humidity_2m');

    await new Promise(resolve => setTimeout(resolve, 350));
    assert.equal(fetchCalls.length, 2);

    delete frontmatter.weather_latitude;
    delete frontmatter.weather_longitude;
    emitMetadataChange();
    await waitFor(() => temp.textContent === '' && humidity.textContent === '', 'stale weather clears when location is missing');
    assert.equal(fetchCalls.length, 2);
  } finally {
    global.fetch = originalFetch;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('updates existing network request declarations and resets approval only when endpoint or method changes', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-net-edit-'));
  try {
    const moduleDir = path.join(root, '.note-modules');
    fs.mkdirSync(moduleDir, { recursive: true });
    fs.writeFileSync(path.join(root, 'note.md'), '');
    fs.writeFileSync(path.join(moduleDir, 'weather-view.json'), JSON.stringify(weatherView, null, 2));

    const { plugin } = await createPlugin(root, {});
    const original = plugin.moduleById('weather-view');
    await plugin.approveSource('weather-view', original.externalData.sources[0]);
    assert.equal(plugin.isSourceApproved('weather-view', original.externalData.sources[0]), true);

    const changedEndpoint = structuredClone(original.externalData);
    changedEndpoint.purpose = '按更新后的接口显示天气';
    changedEndpoint.refresh = { onOpen: true, minIntervalSeconds: 120 };
    changedEndpoint.sources[0].endpoint = 'https://example.com/weather';
    changedEndpoint.sources[0].method = 'POST';
    changedEndpoint.sources[0].params = { latitude: '{note.latitude}', longitude: '{note.longitude}', current: 'temperature_2m' };
    changedEndpoint.sources[0].sends = ['latitude', 'longitude'];
    changedEndpoint.sources[0].receives = ['current.temperature_2m', 'current.relative_humidity_2m'];
    changedEndpoint.sources[0].auth = null;

    const first = await plugin.updateExternalData('weather-view', changedEndpoint);
    assert.deepEqual(first, { ok: true, revokedApprovals: 1 });
    assert.equal(plugin.listConsents().length, 0);
    const saved = JSON.parse(fs.readFileSync(path.join(moduleDir, 'weather-view.json'), 'utf8'));
    assert.deepEqual(saved.externalData, changedEndpoint);
    assert.equal(saved.name, weatherView.name);
    assert.deepEqual(saved.view, weatherView.view);
    assert.equal(saved.active, true);
    assert.equal(plugin.isSourceApproved('weather-view', { name: 'Open-Meteo', endpoint: 'https://example.com/weather', method: 'POST' }), false);

    await plugin.approveSource('weather-view', { name: 'Open-Meteo', endpoint: 'https://example.com/weather', method: 'POST' });
    const changedDetails = structuredClone(plugin.moduleById('weather-view').externalData);
    changedDetails.refresh = { onOpen: true, minIntervalSeconds: 600 };
    changedDetails.sources[0].params.current = 'temperature_2m,relative_humidity_2m';
    changedDetails.sources[0].receives = ['current.temperature_2m'];
    const second = await plugin.updateExternalData('weather-view', changedDetails);
    assert.deepEqual(second, { ok: true, revokedApprovals: 0 });
    assert.equal(plugin.isSourceApproved('weather-view', { name: 'Open-Meteo', endpoint: 'https://example.com/weather', method: 'POST' }), true);

    const invalid = structuredClone(changedDetails);
    invalid.sources[0].endpoint = 'http://insecure.example/weather';
    const rejected = await plugin.updateExternalData('weather-view', invalid);
    assert.equal(rejected.ok, false);
    const unchanged = JSON.parse(fs.readFileSync(path.join(moduleDir, 'weather-view.json'), 'utf8'));
    assert.equal(unchanged.externalData.sources[0].endpoint, 'https://example.com/weather');
    assert.equal(unchanged.externalData.refresh.minIntervalSeconds, 600);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('settings UI edits existing network requests and revokes approval when the endpoint changes', async () => {
  global.__noteModuleNotices = [];
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-net-settings-'));
  try {
    const moduleDir = path.join(root, '.note-modules');
    fs.mkdirSync(moduleDir, { recursive: true });
    fs.writeFileSync(path.join(root, 'note.md'), '');
    fs.writeFileSync(path.join(moduleDir, 'weather-view.json'), JSON.stringify(weatherView, null, 2));

    const { plugin } = await createPlugin(root, {});
    const original = plugin.moduleById('weather-view');
    await plugin.approveSource('weather-view', original.externalData.sources[0]);
    const tab = plugin._settingTabs[0];
    assert.ok(tab, 'settings tab was registered');
    SettingStub.instances = [];
    tab.display();

    assert.equal(SettingStub.instances.some(setting => setting.name === 'Purpose'), false, 'network request settings start collapsed');
    const configureButton = SettingStub.instances
      .flatMap(setting => setting.components)
      .find(component => component.kind === 'button' && component.buttonText === 'Configure');
    assert.ok(configureButton, 'collapsed module shows a Configure toggle button');
    configureButton.clickCallback();

    const findOne = name => {
      const matches = SettingStub.instances.filter(setting => setting.name === name);
      assert.equal(matches.length, 1, `expected one setting named ${name}`);
      return matches[0];
    };
    findOne('Purpose').components[0].onChangeCallback('Updated weather purpose');
    findOne('Refresh on open').components[0].onChangeCallback(true);
    findOne('Minimum manual refresh interval').components[0].onChangeCallback('120');
    findOne('Endpoint').components[0].onChangeCallback('https://example.com/weather');
    findOne('Method').components[0].onChangeCallback('POST');
    findOne('Response fields').components[0].onChangeCallback('current.temperature_2m, current.relative_humidity_2m');
    findOne('Header authentication').components[0].onChangeCallback(true);
    findOne('Secret reference').components[0].onChangeCallback('weather-key');

    const paramRows = SettingStub.instances.filter(setting =>
      setting.components.length === 3 &&
      setting.components[0].kind === 'text' &&
      setting.components[1].kind === 'text' &&
      setting.components[2].kind === 'button' &&
      setting.components[2].buttonText === 'Remove');
    assert.equal(paramRows.length, 3);
    assert.equal(paramRows[2].components[0].value, 'current');
    paramRows[2].components[1].onChangeCallback('temperature_2m,relative_humidity_2m');

    const saveSetting = SettingStub.instances.find(setting =>
      setting.components.some(component => component.kind === 'button' && component.buttonText === 'Save network settings'));
    assert.ok(saveSetting);
    await saveSetting.components.find(component => component.kind === 'button' && component.buttonText === 'Save network settings').clickCallback();

    const saved = JSON.parse(fs.readFileSync(path.join(moduleDir, 'weather-view.json'), 'utf8'));
    assert.equal(saved.externalData.purpose, 'Updated weather purpose');
    assert.deepEqual(saved.externalData.refresh, { onOpen: true, minIntervalSeconds: 120 });
    assert.equal(saved.externalData.sources[0].endpoint, 'https://example.com/weather');
    assert.equal(saved.externalData.sources[0].method, 'POST');
    assert.deepEqual(saved.externalData.sources[0].sends, ['latitude', 'longitude']);
    assert.deepEqual(saved.externalData.sources[0].params, {
      latitude: '{note.latitude}',
      longitude: '{note.longitude}',
      current: 'temperature_2m,relative_humidity_2m'
    });
    assert.deepEqual(saved.externalData.sources[0].receives, ['current.temperature_2m', 'current.relative_humidity_2m']);
    assert.deepEqual(saved.externalData.sources[0].auth, { type: 'header', name: 'Authorization', secretRef: 'weather-key', prefix: 'Bearer ' });
    assert.equal(plugin.listConsents().length, 0);
    assert.ok(global.__noteModuleNotices.some(message => message.includes('Saved network settings') && message.includes('Approval was reset')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('provides declarative setting definitions for Obsidian 1.13 settings search', async () => {
  global.__noteModuleNotices = [];
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-declarative-settings-'));
  try {
    const moduleDir = path.join(root, '.note-modules');
    fs.mkdirSync(moduleDir, { recursive: true });
    fs.writeFileSync(path.join(root, 'note.md'), '');
    fs.writeFileSync(path.join(moduleDir, 'weather-view.json'), JSON.stringify(weatherView, null, 2));
    const { plugin } = await createPlugin(root, {});
    const original = plugin.moduleById('weather-view');
    await plugin.approveSource('weather-view', original.externalData.sources[0]);
    await plugin.setSecret('weather-key', 'test-secret');

    const tab = plugin._settingTabs[0];
    assert.equal(typeof tab.getSettingDefinitions, 'function');
    const definitions = tab.getSettingDefinitions();
    const groups = definitions.filter(definition => definition.type === 'group');
    assert.ok(groups.length >= 5, 'declarative tab exposes grouped settings');
    const items = groups.flatMap(group => group.items);
    const names = items.map(item => item.name);
    assert.ok(names.includes('Interface language'));
    assert.ok(names.includes('Agent skill in this vault'));
    assert.ok(names.includes('Quick start guide'));
    assert.ok(names.includes('Secret: weather-key'));
    assert.ok(names.some(name => name.includes('(weather-view)')));
    assert.ok(names.some(name => name.includes('weather-view → Open-Meteo')));
    const approvalItem = items.find(item => item.name.includes('weather-view → Open-Meteo'));
    assert.equal(approvalItem.desc, 'GET https://api.open-meteo.com/v1/forecast');
    assert.equal(typeof approvalItem.render, 'function');

    SettingStub.instances = [];
    const moduleItem = items.find(item => item.name.includes('(weather-view)'));
    tab.expandedNetworkModuleId = 'weather-view';
    const expandedModuleItem = tab.getSettingDefinitions()
      .filter(definition => definition.type === 'group')
      .flatMap(group => group.items)
      .find(item => item.name.includes('(weather-view)'));
    SettingStub.instances = [];
    expandedModuleItem.render(new SettingStub());
    const renderedNames = SettingStub.instances.map(setting => setting.name);
    assert.ok(renderedNames.includes('Purpose'));
    assert.ok(renderedNames.includes('Endpoint'));
    assert.ok(SettingStub.instances.some(setting => setting.components.some(component => component.kind === 'button' && component.buttonText === 'Save network settings')));
    assert.ok(moduleItem.desc.includes('1 source'));

    const updateHost = SettingStub.instances.find(setting => setting.name === '天气 (weather-view)');
    const closeButton = updateHost.components.find(component => component.kind === 'button' && component.buttonText === 'Close');
    tab.update = () => { tab.updateCount = (tab.updateCount ?? 0) + 1; };
    closeButton.clickCallback();
    assert.equal(tab.expandedNetworkModuleId, null);
    assert.equal(tab.updateCount, 1, 'declarative refreshes go through update()');

    SettingStub.instances = [];
    const languageItem = items.find(item => item.name === 'Interface language');
    languageItem.render(new SettingStub());
    const dropdown = SettingStub.instances.at(-1).components[0];
    await dropdown.onChangeCallback('zh');
    assert.equal(plugin.languagePreference, 'zh');
    assert.equal(tab.updateCount, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('counts and removes module instance blocks when requested', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-delete-'));
  try {
    const moduleDir = path.join(root, '.note-modules');
    fs.mkdirSync(moduleDir, { recursive: true });
    fs.writeFileSync(path.join(moduleDir, 'delete-target.json'), JSON.stringify({
      schemaVersion: 1, id: 'delete-target', name: 'Delete target', description: 'Delete test',
      view: { html: '<p>Delete target</p>' }, active: true, externalData: null
    }, null, 2));
    fs.writeFileSync(path.join(root, 'note-a.md'), '---\npages_read: 3\n---\n\nIntro\n\n```note-module\n{"id":"delete-target"}\n```\n\nOutro\n');
    fs.writeFileSync(path.join(root, 'note-b.md'), 'Before\n\n```note-module\n{"id":"delete-target"}\n```\n\n```note-module\n{"id":"keep-module"}\n```\n');
    fs.writeFileSync(path.join(root, 'note-c.md'), 'No modules here.\n');

    const { plugin } = await createPlugin(root);

    assert.deepEqual(await plugin.countModuleInstances('delete-target'), { notes: 2, instances: 2 });
    const result = await plugin.removeModuleInstances('delete-target');
    assert.deepEqual(result, { notes: 2, instances: 2, failed: [] });

    const noteA = fs.readFileSync(path.join(root, 'note-a.md'), 'utf8');
    assert.ok(noteA.includes('pages_read: 3'));
    assert.ok(noteA.includes('Intro'));
    assert.ok(noteA.includes('Outro'));
    assert.equal(noteA.includes('delete-target'), false);

    const noteB = fs.readFileSync(path.join(root, 'note-b.md'), 'utf8');
    assert.equal(noteB.includes('delete-target'), false);
    assert.ok(noteB.includes('keep-module'));
    assert.equal(fs.readFileSync(path.join(root, 'note-c.md'), 'utf8'), 'No modules here.\n');
    assert.deepEqual(await plugin.countModuleInstances('delete-target'), { notes: 0, instances: 0 });

    const target = plugin.moduleById('delete-target');
    assert.ok(target);
    await plugin.deleteModule(target);
    assert.equal(plugin.moduleById('delete-target'), undefined);
    assert.equal(fs.existsSync(path.join(moduleDir, 'delete-target.json')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('switches the interface between English and Simplified Chinese from settings', async () => {
  global.__noteModuleNotices = [];
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-i18n-'));
  try {
    const moduleDir = path.join(root, '.note-modules');
    fs.mkdirSync(moduleDir, { recursive: true });
    fs.writeFileSync(path.join(root, 'note.md'), '');
    fs.writeFileSync(path.join(moduleDir, 'localized.json'), JSON.stringify({
      schemaVersion: 1, id: 'localized', name: '本地化模块', description: '语言切换测试',
      view: { html: '<button type="button" data-action="increment" data-target="count">加一</button>' },
      active: true, externalData: null
    }, null, 2));

    const { plugin } = await createPlugin(root, { count: 1 });
    const tab = plugin._settingTabs[0];
    assert.equal(plugin.locale, 'en');
    SettingStub.instances = [];
    tab.display();

    const languageSetting = SettingStub.instances.find(setting => setting.name === 'Interface language');
    assert.ok(languageSetting, 'language setting exists in English');
    const dropdown = languageSetting.components.find(component => component.kind === 'dropdown');
    assert.equal(dropdown.value, 'auto');
    assert.deepEqual(dropdown.options, {
      auto: 'Automatic (follow Obsidian)',
      en: 'English',
      zh: '简体中文'
    });

    await dropdown.onChangeCallback('zh');

    assert.equal(plugin.languagePreference, 'zh');
    assert.equal(plugin.locale, 'zh');
    assert.equal(plugin._savedData.language, 'zh');
    assert.ok(global.__noteModuleNotices.includes('界面语言已更新。'));

    const headings = SettingStub.instances.filter(setting => setting.heading).map(setting => setting.name);
    assert.ok(headings.includes('API 密钥'));
    assert.ok(headings.includes('网络请求'));
    assert.ok(headings.includes('已授权的网络来源'));
    const zhLanguageSetting = SettingStub.instances.filter(setting => setting.name === '界面语言').at(-1);
    assert.ok(zhLanguageSetting, 'settings redraw in Chinese');
    const zhDropdown = zhLanguageSetting.components.find(component => component.kind === 'dropdown');
    assert.equal(zhDropdown.value, 'zh');
    assert.deepEqual(zhDropdown.options, {
      auto: '自动（跟随 Obsidian）',
      en: 'English',
      zh: '简体中文'
    });

    const factory = plugin._viewFactories.get('note-modules-manager');
    const sidebar = factory({ containerEl: createDomContainer() });
    sidebar.render();
    const sidebarButtons = [...sidebar.contentEl.querySelectorAll('.note-modules-card-actions button')].map(el => el.textContent);
    assert.deepEqual(sidebarButtons, ['编辑', '复制', '删除']);
    assert.ok(sidebar.contentEl.textContent.includes('你的模块'));

    const moduleContainer = createDomContainer();
    mountModule(plugin, moduleContainer, 'localized');
    assert.ok(moduleContainer.textContent.includes('删除实例'));
    assert.ok(moduleContainer.querySelector('.note-modules-instance-delete'));
    const localizedHandle = moduleContainer.querySelector('.note-modules-instance-drag');
    assert.ok(localizedHandle);
    assert.equal(localizedHandle.getAttribute('title'), '拖动以在笔记内自由移动此模块');

    assert.equal(plugin.t('consentTitle'), '允许网络请求？');
    assert.equal(plugin.t('savedNetworkSettings', { name: '示例' }), '已保存“示例”的网络设置。');

    await plugin.setLanguage('en');
    assert.equal(plugin.locale, 'en');
    const afterEnglish = factory({ containerEl: createDomContainer() });
    afterEnglish.render();
    assert.ok(afterEnglish.contentEl.textContent.includes('Your modules'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('automatic language follows Obsidian when no explicit language is saved', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-i18n-auto-'));
  const previousStorage = global.window.localStorage;
  try {
    fs.writeFileSync(path.join(root, 'note.md'), '');
    global.window.localStorage = { getItem: key => (key === 'language' ? 'zh-CN' : null) };
    const { plugin } = await createPlugin(root, {});
    assert.equal(plugin.languagePreference, 'auto');
    assert.equal(plugin.locale, 'zh');
    assert.equal(plugin.t('yourModules'), '你的模块');
  } finally {
    if (previousStorage === undefined) delete global.window.localStorage;
    else global.window.localStorage = previousStorage;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function createEditorStub(initialText) {
  let text = initialText;
  const offsetOf = pos => {
    const lines = text.split('\n');
    let offset = 0;
    for (let i = 0; i < pos.line; i++) offset += lines[i].length + 1;
    return offset + pos.ch;
  };
  return {
    getValue() { return text; },
    replaceRange(replacement, from, to) {
      const start = offsetOf(from);
      const end = to ? offsetOf(to) : start;
      text = text.slice(0, start) + replacement + text.slice(end);
    }
  };
}

test('reorders module instances by dragging a handle within the note', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-instance-drag-'));
  try {
    const moduleDir = path.join(root, '.note-modules');
    fs.mkdirSync(moduleDir, { recursive: true });
    for (const [id, name] of [['order-a', 'Alpha'], ['order-b', 'Beta']]) {
      fs.writeFileSync(path.join(moduleDir, `${id}.json`), JSON.stringify({
        schemaVersion: 1, id, name, description: '', view: { html: `<p>${name}</p>` }, active: true, externalData: null
      }, null, 2));
    }
    const block = id => ['```note-module', JSON.stringify({ id }), '```'];
    const noteText = ['Intro', '', ...block('order-a'), '', 'Middle', '', ...block('order-b'), '', 'Outro', ''].join('\n');
    fs.writeFileSync(path.join(root, 'note.md'), noteText);

    const { plugin } = await createPlugin(root);
    const processor = plugin._codeBlockProcessors.get('note-module');
    const mountAt = (moduleId, section) => {
      const container = createDomContainer();
      const children = [];
      processor(JSON.stringify({ id: moduleId }), container, {
        docId: 'doc-1', sourcePath: 'note.md',
        addChild(child) { children.push(child); child.onload?.(); },
        getSectionInfo() { return section; }
      });
      return container;
    };

    const containerA = mountAt('order-a', { lineStart: 2, lineEnd: 4 });
    const containerB = mountAt('order-b', { lineStart: 8, lineEnd: 10 });
    assert.equal(containerA.classList.contains('note-modules-module'), true);
    assert.equal(containerB.classList.contains('note-modules-module'), true);
    const handleB = containerB.querySelector('.note-modules-instance-drag');
    assert.ok(handleB, 'instance has a drag handle');
    assert.equal(handleB.draggable, true);
    assert.equal(handleB.getAttribute('aria-label'), 'Drag to move this module anywhere in the note');

    const dataTransfer = {
      data: {},
      setData(type, value) { this.data[type] = value; },
      getData(type) { return this.data[type] ?? ''; },
      effectAllowed: '', dropEffect: ''
    };
    const dragEvent = type => {
      const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
      Object.defineProperty(event, 'clientY', { value: 0 });
      return event;
    };

    handleB.dispatchEvent(dragEvent('dragstart'));
    assert.equal(containerB.classList.contains('is-dragging'), true);
    assert.ok(dataTransfer.getData('application/x-note-module-instance').includes('order-b'));
    assert.equal(dataTransfer.getData('application/x-note-module'), '');
    containerA.dispatchEvent(dragEvent('dragover'));
    assert.equal(containerA.classList.contains('note-modules-instance-drop-before'), true);
    assert.equal(containerA.classList.contains('note-modules-instance-drop-after'), false);
    containerA.dispatchEvent(dragEvent('drop'));
    const expected = ['Intro', '', ...block('order-b'), '', ...block('order-a'), '', 'Middle', '', 'Outro', ''].join('\n');
    await waitFor(() => fs.readFileSync(path.join(root, 'note.md'), 'utf8') === expected, 'instance drag reorder');
    assert.equal(containerB.classList.contains('is-dragging'), false);
    assert.equal(containerA.classList.contains('note-modules-instance-drop-before'), false);
    assert.equal(plugin.instanceDrag, null);
    assert.equal(plugin.instanceDropTarget, null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('reorders module instances through the open Markdown editor when available', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-instance-editor-'));
  try {
    const moduleDir = path.join(root, '.note-modules');
    fs.mkdirSync(moduleDir, { recursive: true });
    fs.writeFileSync(path.join(moduleDir, 'editor-a.json'), JSON.stringify({
      schemaVersion: 1, id: 'editor-a', name: 'Editor A', description: '', view: { html: '<p>A</p>' }, active: true, externalData: null
    }));
    fs.writeFileSync(path.join(moduleDir, 'editor-b.json'), JSON.stringify({
      schemaVersion: 1, id: 'editor-b', name: 'Editor B', description: '', view: { html: '<p>B</p>' }, active: true, externalData: null
    }));
    const block = id => ['```note-module', JSON.stringify({ id }), '```'];
    const noteText = ['Intro', '', ...block('editor-a'), '', 'Middle', '', ...block('editor-b'), '', 'Outro', ''].join('\n');
    fs.writeFileSync(path.join(root, 'note.md'), noteText);

    const { plugin } = await createPlugin(root);
    const editor = createEditorStub(noteText);
    const view = new MarkdownViewStub({});
    view.file = new TFileStub('note.md');
    view.editor = editor;
    plugin.app.workspace.getLeavesOfType = () => [{ view }];

    const moved = await plugin.reorderInstance(new TFileStub('note.md'), { lineStart: 8, lineEnd: 10 }, { lineStart: 2, lineEnd: 4 }, true);
    assert.equal(moved, true);
    const expected = ['Intro', '', ...block('editor-b'), '', ...block('editor-a'), '', 'Middle', '', 'Outro', ''].join('\n');
    assert.equal(editor.getValue(), expected);

    const unchanged = await plugin.reorderInstance(new TFileStub('note.md'), { lineStart: 1, lineEnd: 3 }, { lineStart: 1, lineEnd: 3 }, true);
    assert.equal(unchanged, false);
    assert.equal(plugin.t('instanceMoveFailed'), 'Could not move this module block in the note.');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('moves a module instance to an arbitrary line in the note editor', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-instance-line-'));
  try {
    const moduleDir = path.join(root, '.note-modules');
    fs.mkdirSync(moduleDir, { recursive: true });
    fs.writeFileSync(path.join(moduleDir, 'line-a.json'), JSON.stringify({
      schemaVersion: 1, id: 'line-a', name: 'Line A', description: '', view: { html: '<p>A</p>' }, active: true, externalData: null
    }));
    const block = id => ['```note-module', JSON.stringify({ id }), '```'];
    const noteText = ['Intro', '', ...block('line-a'), '', 'L1', '', 'L2', '', 'Outro', ''].join('\n');
    fs.writeFileSync(path.join(root, 'note.md'), noteText);

    const { plugin } = await createPlugin(root);
    const editor = createEditorStub(noteText);
    const view = new MarkdownViewStub({});
    view.file = new TFileStub('note.md');
    view.editor = editor;
    plugin.app.workspace.getLeavesOfType = () => [{ view }];

    const moved = await plugin.moveInstanceToLine(new TFileStub('note.md'), { lineStart: 2, lineEnd: 4 }, 8);
    assert.equal(moved, true);
    const expected = ['Intro', '', 'L1', '', ...block('line-a'), '', 'L2', '', 'Outro', ''].join('\n');
    assert.equal(editor.getValue(), expected);

    const unchanged = await plugin.moveInstanceToLine(new TFileStub('note.md'), { lineStart: 4, lineEnd: 6 }, 5);
    assert.equal(unchanged, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('drops a module instance onto plain note text at the pointer line', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-instance-free-drop-'));
  try {
    const moduleDir = path.join(root, '.note-modules');
    fs.mkdirSync(moduleDir, { recursive: true });
    fs.writeFileSync(path.join(moduleDir, 'free-a.json'), JSON.stringify({
      schemaVersion: 1, id: 'free-a', name: 'Free A', description: '', view: { html: '<p>A</p>' }, active: true, externalData: null
    }));
    const block = id => ['```note-module', JSON.stringify({ id }), '```'];
    const noteText = ['Intro', '', 'L1', '', 'L2', '', ...block('free-a'), '', 'Outro', ''].join('\n');
    fs.writeFileSync(path.join(root, 'note.md'), noteText);

    const { plugin } = await createPlugin(root);
    const editor = createEditorStub(noteText);
    const lines = noteText.split('\n');
    const lineStartOffsets = [];
    let offset = 0;
    for (const item of lines) { lineStartOffsets.push(offset); offset += item.length + 1; }
    const lineAt = valueOffset => {
      const before = noteText.slice(0, valueOffset);
      const index = before.split('\n').length - 1;
      return { number: index + 1, from: lineStartOffsets[index], to: lineStartOffsets[index] + lines[index].length };
    };
    let pointerOffset = lineStartOffsets[3];
    editor.cm = {
      state: { doc: { length: noteText.length, lines: lines.length, lineAt } },
      contentDOM: { getBoundingClientRect: () => ({ left: 50, width: 500, top: 80, bottom: 400, height: 320 }) },
      posAtCoords: () => pointerOffset,
      coordsAtPos: valueOffset => {
        const line = lineAt(valueOffset);
        const top = 100 + (line.number - 1) * 20;
        return { left: 50, right: 550, top, bottom: top + 20 };
      }
    };
    const view = new MarkdownViewStub({});
    view.file = new TFileStub('note.md');
    view.editor = editor;
    view.getMode = () => 'source';
    const wrapper = dom.document.createElement('div');
    wrapper.className = 'workspace-leaf-content';
    const textLine = dom.document.createElement('div');
    textLine.className = 'cm-line';
    textLine.textContent = 'L2';
    wrapper.appendChild(textLine);
    dom.document.body.appendChild(wrapper);
    view.containerEl = wrapper;
    plugin.app.workspace.getLeavesOfType = () => [{ view }];

    const processor = plugin._codeBlockProcessors.get('note-module');
    const container = createDomContainer();
    const children = [];
    processor(JSON.stringify({ id: 'free-a' }), container, {
      docId: 'doc-1', sourcePath: 'note.md',
      addChild(child) { children.push(child); child.onload?.(); },
      getSectionInfo() { return { lineStart: 6, lineEnd: 8 }; }
    });
    const handle = container.querySelector('.note-modules-instance-drag');
    assert.ok(handle, 'instance drag handle exists');

    const dataTransfer = {
      data: {},
      setData(type, value) { this.data[type] = value; },
      getData(type) { return this.data[type] ?? ''; },
      effectAllowed: '', dropEffect: ''
    };
    const dragEvent = (type, clientY) => {
      const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
      Object.defineProperty(event, 'clientX', { value: 120 });
      Object.defineProperty(event, 'clientY', { value: clientY });
      return event;
    };

    handle.dispatchEvent(dragEvent('dragstart', 0));
    pointerOffset = lineStartOffsets[3];
    const over = dragEvent('dragover', 175);
    textLine.dispatchEvent(over);
    assert.equal(over.defaultPrevented, true, 'dragover over note text is accepted');
    const indicator = dom.document.body.querySelector('.note-modules-instance-drop-line');
    assert.ok(indicator, 'drop line indicator is shown');
    assert.equal(indicator.style.top, '179px');

    textLine.dispatchEvent(dragEvent('drop', 175));
    const expected = ['Intro', '', 'L1', '', ...block('free-a'), '', 'L2', '', 'Outro', ''].join('\n');
    await waitFor(() => editor.getValue() === expected, 'free drop into note text');
    assert.equal(dom.document.body.querySelector('.note-modules-instance-drop-line'), null);
    dom.document.body.removeChild(wrapper);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('drops a sidebar module at the pointer line instead of the editor cursor', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-module-drop-'));
  try {
    const moduleDir = path.join(root, '.note-modules');
    fs.mkdirSync(moduleDir, { recursive: true });
    fs.writeFileSync(path.join(moduleDir, 'drag-new.json'), JSON.stringify({
      schemaVersion: 1, id: 'drag-new', name: 'Drag New', description: '', view: { html: '<p>N</p>' }, active: true, externalData: null
    }));
    const noteText = ['Intro', '', 'L1', '', 'L2', '', 'Outro', ''].join('\n');
    fs.writeFileSync(path.join(root, 'note.md'), noteText);

    const { plugin } = await createPlugin(root);
    const editor = createEditorStub(noteText);
    let scrollTop = 180;
    editor.getScrollInfo = () => ({ top: scrollTop, left: 0 });
    editor.scrollTo = (x, y) => { if (typeof y === 'number') scrollTop = y; };
    editor.listSelections = () => [{ anchor: { line: 6, ch: 2 }, head: { line: 6, ch: 2 } }];
    editor.setSelections = ranges => { editor.restoredSelections = ranges; };
    const baseReplaceRange = editor.replaceRange;
    editor.replaceRange = (replacement, from, to) => {
      baseReplaceRange(replacement, from, to);
      scrollTop = 999;
    };
    const lines = noteText.split('\n');
    const lineStartOffsets = [];
    let offset = 0;
    for (const item of lines) { lineStartOffsets.push(offset); offset += item.length + 1; }
    const lineAt = valueOffset => {
      const before = noteText.slice(0, valueOffset);
      const index = before.split('\n').length - 1;
      return { number: index + 1, from: lineStartOffsets[index], to: lineStartOffsets[index] + lines[index].length };
    };
    let pointerOffset = lineStartOffsets[3];
    editor.cm = {
      state: { doc: { length: noteText.length, lines: lines.length, lineAt } },
      contentDOM: { getBoundingClientRect: () => ({ left: 50, width: 500, top: 80, bottom: 400, height: 320 }) },
      posAtCoords: () => pointerOffset,
      coordsAtPos: valueOffset => {
        const line = lineAt(valueOffset);
        const top = 100 + (line.number - 1) * 20;
        return { left: 50, right: 550, top, bottom: top + 20 };
      }
    };
    const view = new MarkdownViewStub({});
    view.file = new TFileStub('note.md');
    view.editor = editor;
    view.getMode = () => 'source';
    const wrapper = dom.document.createElement('div');
    wrapper.className = 'workspace-leaf-content';
    const scroller = dom.document.createElement('div');
    scroller.className = 'cm-scroller';
    let scrollValue = 0;
    Object.defineProperty(scroller, 'scrollTop', {
      get: () => scrollValue,
      set: value => { scrollValue = value; },
      configurable: true
    });
    scroller.getBoundingClientRect = () => ({ left: 0, right: 600, top: 100, bottom: 400, height: 300, width: 600 });
    wrapper.appendChild(scroller);
    const textLine = dom.document.createElement('div');
    textLine.className = 'cm-line';
    textLine.textContent = 'L2';
    wrapper.appendChild(textLine);
    dom.document.body.appendChild(wrapper);
    view.containerEl = wrapper;
    plugin.app.workspace.getLeavesOfType = () => [{ view }];

    const rafQueue = [];
    const previousRaf = dom.window.requestAnimationFrame;
    const previousCancel = dom.window.cancelAnimationFrame;
    const previousElementFromPoint = dom.document.elementFromPoint;
    dom.window.requestAnimationFrame = callback => { rafQueue.push(callback); return rafQueue.length; };
    dom.window.cancelAnimationFrame = () => {};
    dom.document.elementFromPoint = () => textLine;

    const card = dom.document.createElement('div');
    card.className = 'note-modules-card';
    card.setAttribute('data-module-id', 'drag-new');
    dom.document.body.appendChild(card);

    const dataTransfer = {
      data: {},
      setData(type, value) { this.data[type] = value; },
      getData(type) { return this.data[type] ?? ''; },
      effectAllowed: '', dropEffect: ''
    };
    const dragEvent = (type, clientY) => {
      const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
      Object.defineProperty(event, 'clientX', { value: 120 });
      Object.defineProperty(event, 'clientY', { value: clientY });
      return event;
    };

    plugin.beginModuleDrag('drag-new', card);
    assert.equal(plugin.moduleDragState?.id, 'drag-new');
    assert.equal(card.classList.contains('is-dragging'), true);

    pointerOffset = lineStartOffsets[4];
    const over = dragEvent('dragover', 175);
    textLine.dispatchEvent(over);
    assert.equal(over.defaultPrevented, true, 'dragover over note text is accepted for a sidebar module');
    assert.equal(dataTransfer.dropEffect, 'copy');
    const indicator = dom.document.body.querySelector('.note-modules-instance-drop-line');
    assert.ok(indicator, 'drop line indicator is shown for a sidebar module');
    assert.equal(indicator.style.top, '179px');

    textLine.dispatchEvent(dragEvent('dragover', 395));
    assert.equal(scrollValue, 0, 'no scroll before the animation tick runs');
    const tick = rafQueue.shift();
    assert.equal(typeof tick, 'function', 'dragover schedules an auto-scroll tick');
    tick();
    assert.ok(scrollValue > 0, 'dragging near the bottom edge scrolls the note down');

    textLine.dispatchEvent(dragEvent('drop', 175));
    const block = ['```note-module', JSON.stringify({ id: 'drag-new' }), '```'];
    const expected = ['Intro', '', 'L1', '', ...block, '', 'L2', '', 'Outro', ''].join('\n');
    await waitFor(() => editor.getValue() === expected, 'sidebar module dropped at the pointer line');
    assert.equal(plugin.moduleDragState, null);
    assert.equal(plugin.dragAutoScroll, null, 'auto-scroll stops after drop');
    assert.equal(card.classList.contains('is-dragging'), false);
    assert.equal(dom.document.body.querySelector('.note-modules-instance-drop-line'), null);
    assert.equal(scrollTop, 180, 'the note keeps its scroll position after the insert');
    assert.deepEqual(editor.restoredSelections, [{ anchor: { line: 10, ch: 2 }, head: { line: 10, ch: 2 } }]);
    card.dispatchEvent(dragEvent('dragend', 0));
    dom.document.body.removeChild(wrapper);
    dom.document.body.removeChild(card);
    if (previousRaf === undefined) delete dom.window.requestAnimationFrame; else dom.window.requestAnimationFrame = previousRaf;
    if (previousCancel === undefined) delete dom.window.cancelAnimationFrame; else dom.window.cancelAnimationFrame = previousCancel;
    if (previousElementFromPoint === undefined) delete dom.document.elementFromPoint; else dom.document.elementFromPoint = previousElementFromPoint;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('removes a module instance without scrolling the note to another instance', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-instance-remove-'));
  try {
    const noteText = ['Intro', '', '```note-module', '{"id":"alpha"}', '```', '', 'Outro', ''].join('\n');
    fs.writeFileSync(path.join(root, 'note.md'), noteText);
    const { plugin } = await createPlugin(root);
    const editor = createEditorStub(noteText);
    let scrollTop = 140;
    editor.getScrollInfo = () => ({ top: scrollTop, left: 0 });
    editor.scrollTo = (x, y) => { if (typeof y === 'number') scrollTop = y; };
    editor.listSelections = () => [{ anchor: { line: 0, ch: 2 }, head: { line: 0, ch: 2 } }];
    editor.setSelections = ranges => { editor.restoredSelections = ranges; };
    const baseReplaceRange = editor.replaceRange;
    editor.replaceRange = (replacement, from, to) => {
      baseReplaceRange(replacement, from, to);
      scrollTop = 999;
    };
    const view = new MarkdownViewStub({});
    view.file = new TFileStub('note.md');
    view.editor = editor;
    view.getMode = () => 'source';
    view.containerEl = dom.document.createElement('div');
    plugin.app.workspace.getLeavesOfType = () => [{ view }];

    plugin.removeModuleBlock(new TFileStub('note.md'), { lineStart: 2, lineEnd: 4 });
    assert.equal(editor.getValue(), ['Intro', '', '', 'Outro', ''].join('\n'));
    assert.equal(scrollTop, 140, 'removing an instance keeps the scroll position');
    assert.deepEqual(editor.restoredSelections, [{ anchor: { line: 0, ch: 2 }, head: { line: 0, ch: 2 } }]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('installs and updates the bundled Agent skill in project skill folders', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-skill-'));
  try {
    const { plugin } = await createPlugin(root);
    const bundled = fs.readFileSync(path.join(__dirname, '..', 'skills', 'note-modules', 'SKILL.md'), 'utf8');
    const codexPath = path.join(root, '.agents', 'skills', 'note-modules', 'SKILL.md');
    const claudePath = path.join(root, '.claude', 'skills', 'note-modules', 'SKILL.md');
    assert.equal(fs.readFileSync(codexPath, 'utf8'), bundled);
    assert.equal(fs.readFileSync(claudePath, 'utf8'), bundled);

    fs.writeFileSync(claudePath, 'stale content');
    const updated = await plugin.ensureAgentSkill();
    assert.deepEqual(updated.written, ['.claude/skills/note-modules/SKILL.md']);
    assert.deepEqual(updated.failed, []);
    assert.equal(fs.readFileSync(claudePath, 'utf8'), bundled);

    const unchanged = await plugin.ensureAgentSkill();
    assert.deepEqual(unchanged.written, []);
    assert.deepEqual(unchanged.failed, []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('runs the guided tour with spotlight steps that advance on real clicks', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-tour-'));
  dom.document.body.innerHTML = '';
  let plugin = null;
  try {
    ({ plugin } = await createPlugin(root));
    plugin.app.workspace.containerEl = { ownerDocument: dom.document };

    const rect = (left, top, width, height) => ({ left, top, right: left + width, bottom: top + height, width, height, x: left, y: top });
    const card = dom.document.createElement('div');
    card.className = 'note-modules-card';
    card.setAttribute('data-module-id', 'sample-location-weather');
    card.getBoundingClientRect = () => rect(800, 120, 180, 80);
    dom.document.body.appendChild(card);

    await plugin.startQuickStart();
    const tourRoot = dom.document.querySelector('.note-modules-tour');
    assert.ok(tourRoot, 'tour overlay is mounted');
    const tooltip = () => dom.document.querySelector('.note-modules-tour-tooltip');
    const nextButton = () => dom.document.querySelector('.note-modules-tour-tooltip button.mod-cta');
    const click = el => el.dispatchEvent(new dom.window.Event('click', { bubbles: true }));
    const waitText = async (text, label) => waitFor(() => tooltip().textContent.includes(text), label);

    assert.ok(tooltip().textContent.includes('Step 1 of 5'));
    assert.ok(tooltip().textContent.includes('turns your notes into interactive cards'));
    assert.ok(tooltip().textContent.includes('This short tour uses the built-in'));
    assert.equal(dom.document.querySelector('.note-modules-tour-spotlight').style.display, 'none');
    assert.equal(dom.document.querySelector('.note-modules-tour-arrow').style.display, 'none');
    assert.equal(plugin.tour !== null, true);

    click(nextButton());
    assert.ok(tooltip().textContent.includes('Step 2 of 5'));
    assert.ok(tooltip().textContent.includes('Drag the built-in example'));
    await waitFor(() => dom.document.querySelector('.note-modules-tour-spotlight').style.display === 'block', 'spotlight on card');
    assert.equal(dom.document.querySelector('.note-modules-tour-arrow').style.display, 'block');

    const instance = dom.document.createElement('div');
    instance.setAttribute('data-note-module-instance', 'sample-location-weather');
    instance.getBoundingClientRect = () => rect(200, 120, 500, 220);
    const deleteButton = dom.document.createElement('button');
    deleteButton.className = 'note-modules-instance-delete';
    deleteButton.getBoundingClientRect = () => rect(660, 80, 90, 26);
    instance.appendChild(deleteButton);
    dom.document.body.appendChild(instance);

    await waitText('Step 3 of 5', 'step 3 after drag');
    assert.ok(tooltip().textContent.includes('Allow this source'));
    assert.ok(tooltip().textContent.includes('as soon as the instance is created'));

    const allowButton = dom.document.createElement('button');
    allowButton.className = 'note-modules-consent-allow';
    allowButton.getBoundingClientRect = () => rect(500, 420, 150, 32);
    dom.document.body.appendChild(allowButton);
    await waitFor(() => dom.document.querySelector('.note-modules-tour-spotlight').style.left === '494px', 'spotlight on allow button');

    click(allowButton);
    assert.ok(tooltip().textContent.includes('Step 4 of 5'));
    assert.ok(tooltip().textContent.includes('remove this example instance'));
    assert.ok(tooltip().textContent.includes('Delete instance'));
    await waitFor(() => dom.document.querySelector('.note-modules-tour-spotlight').style.width === '512px', 'spotlight on whole instance');
    assert.equal(dom.document.querySelector('.note-modules-tour-spotlight').style.left, '194px');

    click(nextButton());
    assert.ok(tooltip().textContent.includes('Step 5 of 5'));
    assert.ok(tooltip().textContent.includes('Create your own modules'));
    assert.ok(tooltip().textContent.includes('.agents/skills/note-modules/SKILL.md'));
    assert.ok(tooltip().textContent.includes('Create a reading focus module for this note.'));
    assert.equal(dom.document.querySelector('.note-modules-tour-spotlight').style.display, 'none');
    assert.equal(dom.document.querySelector('.note-modules-tour-arrow').style.display, 'none');

    let copiedText = null;
    const navigatorPrototype = Object.getPrototypeOf(dom.window.navigator);
    Object.defineProperty(navigatorPrototype, 'clipboard', {
      value: { writeText: async text => { copiedText = text; } },
      configurable: true
    });
    const copyButton = dom.document.querySelector('.note-modules-tour-copy');
    assert.ok(copyButton, 'step 5 has a copy prompt button');
    assert.equal(copyButton.textContent, 'Copy prompt');
    click(copyButton);
    await waitFor(() => copyButton.textContent === 'Copied', 'copy button confirms the prompt was copied');
    assert.ok(copiedText && copiedText.startsWith('Create a reading focus module for this note.'));
    assert.ok(copiedText.includes('reading_preflight'));

    click(nextButton());
    assert.equal(dom.document.querySelector('.note-modules-tour'), null);
  } finally {
    if (plugin) plugin.endTour();
    dom.document.body.innerHTML = '';
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('skips the approval step when Open-Meteo is already approved', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-tour-approved-'));
  dom.document.body.innerHTML = '';
  let plugin = null;
  try {
    ({ plugin } = await createPlugin(root, {}, {
      sampleModuleSeeded: false,
      consents: {
        'sample-location-weather::Open-Meteo': {
          endpoint: 'https://api.open-meteo.com/v1/forecast',
          method: 'GET',
          approvedAt: '2026-12-16T00:00:00.000Z'
        }
      }
    }));
    plugin.app.workspace.containerEl = { ownerDocument: dom.document };

    await plugin.startQuickStart();
    const click = el => el.dispatchEvent(new dom.window.Event('click', { bubbles: true }));
    const tooltip = () => dom.document.querySelector('.note-modules-tour-tooltip');
    assert.ok(tooltip().textContent.includes('Step 1 of 5'));
    click(dom.document.querySelector('.note-modules-tour-tooltip button.mod-cta'));
    assert.ok(tooltip().textContent.includes('Step 2 of 5'));

    const instance = dom.document.createElement('div');
    instance.setAttribute('data-note-module-instance', 'sample-location-weather');
    const deleteButton = dom.document.createElement('button');
    deleteButton.className = 'note-modules-instance-delete';
    instance.appendChild(deleteButton);
    dom.document.body.appendChild(instance);

    await waitFor(() => tooltip().textContent.includes('Step 4 of 5'), 'skip approval step when already approved');
    assert.equal(tooltip().textContent.includes('Step 3 of 5'), false);
    assert.ok(tooltip().textContent.includes('remove this example instance'));
  } finally {
    if (plugin) plugin.endTour();
    dom.document.body.innerHTML = '';
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('seeds an example note once with weather properties and keeps user edits', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-example-note-'));
  try {
    fs.writeFileSync(path.join(root, 'note.md'), '');
    const { plugin } = await createPlugin(root, {}, { exampleNoteSeeded: false });
    const notePath = path.join(root, 'Agent Widgets Example.md');
    assert.equal(fs.existsSync(notePath), true);
    const content = fs.readFileSync(notePath, 'utf8');
    assert.ok(content.includes('weather_latitude: 39.9042'));
    assert.ok(content.includes('weather_longitude: 116.4074'));
    assert.ok(content.includes('weather_place:'));
    assert.ok(content.includes('Example: Location weather'));
    assert.equal(plugin._savedData.exampleNoteSeeded, true);

    fs.unlinkSync(notePath);
    const { app } = createApp(root, {});
    const reloaded = new NoteModulesPlugin(app, { id: 'note-modules' });
    reloaded._loadedData = plugin._savedData;
    await reloaded.onload();
    assert.equal(fs.existsSync(notePath), false);

    fs.writeFileSync(notePath, 'my edited example note');
    const { app: app2 } = createApp(root, {});
    const fresh = new NoteModulesPlugin(app2, { id: 'note-modules' });
    fresh._loadedData = { secrets: {}, consents: {}, sampleModuleSeeded: true, exampleNoteSeeded: false };
    await fresh.onload();
    assert.equal(fs.readFileSync(notePath, 'utf8'), 'my edited example note');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('detects externally written modules in the hidden folder by polling', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-poll-'));
  try {
    const moduleDir = path.join(root, '.note-modules');
    fs.mkdirSync(moduleDir, { recursive: true });
    fs.writeFileSync(path.join(root, 'note.md'), '');
    const { plugin } = await createPlugin(root);
    assert.equal(plugin.modules().length, 0);

    const external = { ...readingView, id: 'external-module', name: '外部生成模块' };
    fs.writeFileSync(path.join(moduleDir, 'external-module.json'), JSON.stringify(external, null, 2));
    await plugin.pollModuleFiles();
    assert.equal(plugin.moduleById('external-module').name, '外部生成模块');

    fs.writeFileSync(path.join(moduleDir, 'external-module.json'), JSON.stringify({ ...external, name: '已更新模块' }, null, 2));
    await plugin.pollModuleFiles();
    assert.equal(plugin.moduleById('external-module').name, '已更新模块');

    fs.unlinkSync(path.join(moduleDir, 'external-module.json'));
    await plugin.pollModuleFiles();
    assert.equal(plugin.moduleById('external-module'), undefined);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('built-in example requests weather on creation and opens the approval dialog first', async () => {
  const originalFetch = global.fetch;
  const fetchCalls = [];
  global.fetch = async (url) => {
    fetchCalls.push(String(url));
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        current: { temperature_2m: 12.3, relative_humidity_2m: 45, wind_speed_10m: 8 }
      })
    };
  };
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-sample-auto-'));
  try {
    fs.writeFileSync(path.join(root, 'note.md'), '');
    const { plugin } = await createPlugin(root, {
      weather_place: '北京',
      weather_latitude: 39.9042,
      weather_longitude: 116.4074
    }, { sampleModuleSeeded: false });
    ModalStub.instances.length = 0;

    const container = createDomContainer();
    mountModule(plugin, container, 'sample-location-weather');
    await waitFor(() => ModalStub.instances.length === 1, 'consent dialog opens automatically on instance creation');
    const modal = ModalStub.instances[0];
    assert.equal(modal.title, plugin.t('consentTitle'));
    assert.equal(fetchCalls.length, 0);
    const findAllow = el => {
      if (typeof el.cls === 'string' && el.cls.includes('note-modules-consent-allow')) return el;
      for (const child of el.children ?? []) {
        const found = findAllow(child);
        if (found) return found;
      }
      return null;
    };
    const allowButton = findAllow(modal.contentEl);
    assert.ok(allowButton, 'dialog exposes the allow button');
    for (const listener of allowButton.listeners.get('click') ?? []) listener();
    await waitFor(() => {
      const temp = container.querySelector('[data-bind="net:Open-Meteo:current.temperature_2m"]');
      return temp && temp.textContent === '12.3';
    }, 'weather displayed after approval');
    assert.equal(fetchCalls.length, 1);
    assert.ok(fetchCalls[0].includes('latitude=39.9042'));
    assert.ok(fetchCalls[0].includes('longitude=116.4074'));
    assert.equal(container.querySelector('[data-bind="net:Open-Meteo:current.relative_humidity_2m"]').textContent, '45');
  } finally {
    global.fetch = originalFetch;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('seeds the built-in example module once and leaves user files alone', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-sample-'));
  try {
    fs.writeFileSync(path.join(root, 'note.md'), '');
    const { plugin } = await createPlugin(root, {}, { sampleModuleSeeded: false });
    const target = path.join(root, '.note-modules', 'sample-location-weather.json');
    assert.equal(fs.existsSync(target), true);
    const sample = plugin.moduleById('sample-location-weather');
    assert.ok(sample);
    assert.equal(sample.name, 'Example: Location weather');
    const source = sample.externalData.sources[0];
    assert.equal(source.endpoint, 'https://api.open-meteo.com/v1/forecast');
    assert.equal(source.auth, null);
    assert.deepEqual(source.sends, ['weather_latitude', 'weather_longitude']);
    assert.equal(source.params.latitude, '{note.weather_latitude}');
    assert.equal(sample.externalData.refresh.onOpen, true);
    assert.equal(plugin._savedData.sampleModuleSeeded, true);

    const container = createDomContainer();
    mountModule(plugin, container, 'sample-location-weather');
    assert.ok(container.querySelector('input[data-bind="weather_latitude"]'));
    assert.ok(container.querySelector('input[data-bind="weather_place"]'));
    assert.ok(container.querySelector('[data-if-not="weather_latitude"]'));
    assert.equal(container.textContent.includes('Open-Meteo'), true);

    fs.unlinkSync(target);
    const { app } = createApp(root, {});
    const reloaded = new NoteModulesPlugin(app, { id: 'note-modules' });
    reloaded._loadedData = plugin._savedData;
    await reloaded.onload();
    assert.equal(fs.existsSync(target), false);
    assert.equal(reloaded.moduleById('sample-location-weather'), undefined);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('does not overwrite an existing module with the sample id', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-sample-existing-'));
  try {
    const moduleDir = path.join(root, '.note-modules');
    fs.mkdirSync(moduleDir, { recursive: true });
    const custom = { schemaVersion: 1, id: 'sample-location-weather', name: 'My custom module', view: { html: '<p>custom</p>' }, active: true, externalData: null };
    const target = path.join(moduleDir, 'sample-location-weather.json');
    fs.writeFileSync(target, JSON.stringify(custom, null, 2));
    const { plugin } = await createPlugin(root, {}, { sampleModuleSeeded: false });
    assert.equal(JSON.parse(fs.readFileSync(target, 'utf8')).name, 'My custom module');
    assert.equal(plugin.moduleById('sample-location-weather').name, 'My custom module');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

const scriptedModule = {
  schemaVersion: 1,
  id: 'pomodoro-script',
  name: '番茄钟',
  description: '使用沙箱脚本实现的番茄钟。',
  view: {
    html: '<div class="pomodoro"><span id="clock">25:00</span><button type="button" id="toggle">开始专注</button></div>',
    css: '.pomodoro { border: 1px solid var(--background-modifier-border); padding: 12px; }',
    script: 'var clock = document.getElementById("clock"); document.getElementById("toggle").addEventListener("click", function () { clock.textContent = "focus"; });'
  },
  permissions: ['note.read', 'note.write', 'storage'],
  active: true,
  externalData: null
};

test('scripted modules stay disabled until the user enables scripts and then render immediately', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-script-'));
  try {
    const moduleDir = path.join(root, '.note-modules');
    fs.mkdirSync(moduleDir, { recursive: true });
    fs.writeFileSync(path.join(root, 'note.md'), '');
    fs.writeFileSync(path.join(moduleDir, 'pomodoro-script.json'), JSON.stringify(scriptedModule, null, 2));
    fs.writeFileSync(path.join(moduleDir, 'invalid-permissions.json'), JSON.stringify({
      schemaVersion: 1, id: 'invalid-permissions', name: 'Bad permissions',
      view: { html: '<p>x</p>', script: '1' }, permissions: ['admin'], active: true, externalData: null
    }, null, 2));
    fs.writeFileSync(path.join(moduleDir, 'permissions-without-script.json'), JSON.stringify({
      schemaVersion: 1, id: 'permissions-without-script', name: 'No script',
      view: { html: '<p>x</p>' }, permissions: ['note.read'], active: true, externalData: null
    }, null, 2));

    const { plugin } = await createPlugin(root);
    assert.equal(plugin.moduleById('invalid-permissions'), undefined);
    assert.equal(plugin.moduleById('permissions-without-script'), undefined);
    assert.equal(plugin.moduleFileErrors().length, 2);
    assert.equal(plugin.allowScripts, false);

    const container = createDomContainer();
    mountModule(plugin, container, 'pomodoro-script');
    assert.equal(container.querySelector('iframe'), null, 'scripts are not rendered while disabled');
    assert.ok(container.querySelector('.note-modules-script-disabled'));
    assert.ok(container.textContent.includes(plugin.t('scriptModuleDisabled')));

    await plugin.setAllowScripts(true);
    const iframe = container.querySelector('iframe');
    assert.ok(iframe, 'newly enabled scripts re-render the mounted instance');
    assert.equal(container.querySelector('.note-modules-script-disabled'), null);
    assert.equal(iframe.getAttribute('sandbox'), 'allow-scripts');
    assert.equal(iframe.getAttribute('sandbox').includes('allow-same-origin'), false);
    const srcdoc = iframe.getAttribute('srcdoc') ?? iframe.srcdoc;
    assert.ok(srcdoc.includes('Content-Security-Policy'));
    assert.ok(srcdoc.includes("default-src 'none'"));
    assert.ok(srcdoc.includes("connect-src 'none'"));
    assert.ok(/script-src 'nonce-[A-Za-z0-9]+'/.test(srcdoc));
    assert.ok(srcdoc.includes('__noteModules'));
    assert.ok(srcdoc.includes('id="clock"'));
    assert.ok(srcdoc.includes('addEventListener("click"'));
    assert.ok(srcdoc.includes('.note-modules-view.note-modules-scope-'));
    assert.ok(srcdoc.includes('.pomodoro {'));

    await plugin.setAllowScripts(false);
    assert.equal(container.querySelector('iframe'), null, 'disabling scripts removes the sandbox');
    assert.ok(container.querySelector('.note-modules-script-disabled'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('scripted modules are opt-in from settings', async () => {
  global.__noteModuleNotices = [];
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-script-setting-'));
  try {
    const moduleDir = path.join(root, '.note-modules');
    fs.mkdirSync(moduleDir, { recursive: true });
    fs.writeFileSync(path.join(root, 'note.md'), '');
    fs.writeFileSync(path.join(moduleDir, 'pomodoro-script.json'), JSON.stringify(scriptedModule, null, 2));

    const { plugin } = await createPlugin(root);
    const tab = plugin._settingTabs[0];
    const items = tab.getSettingDefinitions().filter(definition => definition.type === 'group').flatMap(group => group.items);
    const scriptItem = items.find(item => item.name === 'Allow scripted modules');
    assert.ok(scriptItem, 'declarative settings expose the script toggle');
    assert.ok(scriptItem.desc.includes('Off by default'));

    SettingStub.instances = [];
    scriptItem.render(new SettingStub());
    const toggle = SettingStub.instances.at(-1).components.find(component => component.kind === 'toggle');
    assert.equal(toggle.value, false);

    const factory = plugin._viewFactories.get('note-modules-manager');
    const sidebar = factory({ containerEl: createDomContainer() });
    sidebar.render();
    assert.equal(sidebar.contentEl.textContent.includes('Allow scripted modules'), false, 'sidebar does not show the script toggle or hint');

    await toggle.onChangeCallback(true);
    assert.equal(plugin.allowScripts, true);
    assert.equal(plugin._savedData.allowScripts, true);
    assert.ok(global.__noteModuleNotices.includes('Scripted modules are enabled.'));

    SettingStub.instances = [];
    tab.display();
    const imperative = SettingStub.instances.find(setting => setting.name === 'Allow scripted modules');
    assert.ok(imperative, 'imperative settings rendering also shows the script toggle');
    const imperativeToggle = imperative.components.find(component => component.kind === 'toggle');
    assert.equal(imperativeToggle.value, true);
    await imperativeToggle.onChangeCallback(false);
    assert.equal(plugin.allowScripts, false);
    assert.ok(global.__noteModuleNotices.includes('Scripted modules are disabled.'));

    await plugin.setAllowScripts(true);
    const { app } = createApp(root, {});
    const reloaded = new NoteModulesPlugin(app, { id: 'note-modules' });
    reloaded._loadedData = plugin._savedData;
    await reloaded.onload();
    assert.equal(reloaded.allowScripts, true, 'the script toggle persists across reloads');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('script bridge validates frame origin token, permissions and API calls', async () => {
  const posted = [];
  const calls = [];
  const errors = [];
  const container = createDomContainer();
  const host = {
    doc: dom.document,
    container,
    view: scriptedModule.view,
    title: scriptedModule.name,
    themeElement: container,
    permissions: ['note.read', 'note.write', 'storage'],
    readNote: () => ({ pages_read: 2 }),
    writeNote: async (key, value) => { calls.push(['note.set', key, value]); return true; },
    readStorage: async key => (key === 'state' ? { phase: 'focus' } : null),
    writeStorage: async (key, value) => { calls.push(['storage.set', key, value]); },
    fetchSource: async (sourceName, params) => { calls.push(['fetch', sourceName, params]); return { 'current.temperature_2m': 12 }; },
    notify: message => { calls.push(['notify', message]); },
    onError: message => { errors.push(message); }
  };
  const sandbox = new ScriptSandbox(host);
  const fakeContentWindow = { postMessage(message) { posted.push(message); } };
  const fakeIframe = { contentWindow: fakeContentWindow, setCssStyles(styles) { this.styles = styles; }, remove() { this.removed = true; } };
  sandbox.iframe = fakeIframe;
  sandbox.token = 'test-token';
  const dispatch = data => sandbox.handleMessage({ source: fakeContentWindow, data });

  dispatch({ __noteModules: true, token: 'wrong-token', type: 'call', id: 1, method: 'notify', args: ['ignored'] });
  dispatch({ __noteModules: true, token: 'test-token', type: 'call', id: 2, method: 'note.get', args: ['pages_read'] });
  await waitFor(() => posted.some(message => message.id === 2), 'note.get result');
  const getResult = posted.find(message => message.id === 2);
  assert.equal(getResult.ok, true);
  assert.equal(getResult.value, 2);
  assert.equal(getResult.token, 'test-token');
  assert.equal(posted.some(message => message.id === 1), false);

  dispatch({ __noteModules: true, token: 'test-token', type: 'call', id: 3, method: 'note.set', args: ['pages_read', 3] });
  await waitFor(() => posted.some(message => message.id === 3), 'note.set result');
  assert.deepEqual(calls[0], ['note.set', 'pages_read', 3]);
  assert.equal(posted.find(message => message.id === 3).ok, true);

  host.permissions = ['note.read'];
  dispatch({ __noteModules: true, token: 'test-token', type: 'call', id: 4, method: 'note.set', args: ['pages_read', 4] });
  await waitFor(() => posted.some(message => message.id === 4), 'permission denial result');
  const denied = posted.find(message => message.id === 4);
  assert.equal(denied.ok, false);
  assert.ok(denied.error.includes('note.write'));

  dispatch({ __noteModules: true, token: 'test-token', type: 'call', id: 5, method: 'fetch', args: ['Open-Meteo', { latitude: 40 }] });
  await waitFor(() => posted.some(message => message.id === 5), 'fetch result');
  assert.deepEqual(posted.find(message => message.id === 5).value, { 'current.temperature_2m': 12 });
  assert.deepEqual(calls[calls.length - 1], ['fetch', 'Open-Meteo', { latitude: 40 }]);

  dispatch({ __noteModules: true, token: 'test-token', type: 'resize', height: 345 });
  assert.equal(fakeIframe.styles.height, '345px');
  dispatch({ __noteModules: true, token: 'test-token', type: 'error', message: 'boom' });
  assert.deepEqual(errors, ['boom']);

  sandbox.pushNote({ pages_read: 5 });
  const noteMessage = posted.find(message => message.type === 'note');
  assert.deepEqual(noteMessage.values, { pages_read: 5 });
  host.permissions = [];
  sandbox.pushNote({ pages_read: 6 });
  assert.equal(posted.filter(message => message.type === 'note').length, 1);
  sandbox.destroy();
  assert.equal(fakeIframe.removed, true);
});

test('script API enforces permissions, validates values and forwards declared network sources', async () => {
  const calls = [];
  const storage = { state: { phase: 'focus' } };
  const context = {
    permissions: ['note.read', 'note.write', 'storage'],
    readNote: () => ({ pages_read: 2, title: 'Reading' }),
    writeNote: async (key, value) => { calls.push(['note.set', key, value]); return true; },
    readStorage: async key => (Object.prototype.hasOwnProperty.call(storage, key) ? storage[key] : null),
    writeStorage: async (key, value) => { storage[key] = value; calls.push(['storage.set', key, value]); },
    fetchSource: async (sourceName, params) => { calls.push(['fetch', sourceName, params]); return { 'current.temperature_2m': 12 }; },
    notify: message => { calls.push(['notify', message]); }
  };
  assert.equal(await executeScriptCall(context, 'note.get', ['pages_read']), 2);
  assert.equal(await executeScriptCall(context, 'note.get', ['missing']), null);
  await assert.rejects(executeScriptCall(context, 'note.get', ['bad.prop']), /property names/);
  assert.equal(await executeScriptCall(context, 'note.set', ['pages_read', 3]), true);
  assert.deepEqual(calls[0], ['note.set', 'pages_read', 3]);
  assert.deepEqual(await executeScriptCall(context, 'storage.get', ['state']), { phase: 'focus' });
  await executeScriptCall(context, 'storage.set', ['state', { phase: 'break' }]);
  assert.deepEqual(storage.state, { phase: 'break' });
  await assert.rejects(executeScriptCall(context, 'storage.get', ['__proto__']), /Storage keys/);
  await assert.rejects(executeScriptCall(context, 'storage.set', ['state', 'x'.repeat(17000)]), /larger/);
  assert.equal(await executeScriptCall(context, 'notify', ['done']), null);
  assert.deepEqual(calls[calls.length - 1], ['notify', 'done']);
  await assert.rejects(executeScriptCall(context, 'notify', ['x'.repeat(501)]), /limited/);
  assert.deepEqual(await executeScriptCall(context, 'fetch', ['Open-Meteo', { latitude: 39.9 }]), { 'current.temperature_2m': 12 });
  assert.deepEqual(calls[calls.length - 1], ['fetch', 'Open-Meteo', { latitude: 39.9 }]);
  await assert.rejects(executeScriptCall(context, 'fetch', ['Open-Meteo', 'bad']), /params must be/);

  const readOnly = { ...context, permissions: ['note.read'] };
  await assert.rejects(executeScriptCall(readOnly, 'note.set', ['pages_read', 1]), /Permission "note.write"/);
  await assert.rejects(executeScriptCall(readOnly, 'storage.get', ['state']), /Permission "storage"/);
  await assert.rejects(executeScriptCall(context, 'unknown', []), /Unknown script API/);
});

test('persists script storage per module and note and clears it with the module', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-script-storage-'));
  try {
    const moduleDir = path.join(root, '.note-modules');
    fs.mkdirSync(moduleDir, { recursive: true });
    fs.writeFileSync(path.join(root, 'note.md'), '');
    fs.writeFileSync(path.join(moduleDir, 'pomodoro-script.json'), JSON.stringify(scriptedModule, null, 2));
    const { plugin } = await createPlugin(root, {}, { scriptStorage: { 'pomodoro-script::note.md': { state: { phase: 'focus' } } } });
    assert.deepEqual(plugin.getScriptStorage('pomodoro-script', 'note.md', 'state'), { phase: 'focus' });
    assert.equal(plugin.getScriptStorage('pomodoro-script', 'note.md', 'missing'), null);
    await plugin.setScriptStorage('pomodoro-script', 'note.md', 'round', 2);
    assert.equal(plugin._savedData.scriptStorage['pomodoro-script::note.md'].round, 2);

    const { app } = createApp(root, {});
    const reloaded = new NoteModulesPlugin(app, { id: 'note-modules' });
    reloaded._loadedData = plugin._savedData;
    await reloaded.onload();
    assert.deepEqual(reloaded.getScriptStorage('pomodoro-script', 'note.md', 'state'), { phase: 'focus' });
    assert.equal(reloaded.getScriptStorage('pomodoro-script', 'note.md', 'round'), 2);
    await reloaded.deleteModule(reloaded.moduleById('pomodoro-script'));
    assert.equal(reloaded.getScriptStorage('pomodoro-script', 'note.md', 'state'), null);
    assert.deepEqual(reloaded._savedData.scriptStorage, {});
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('scripted modules fetch only declared network sources and can override declared sends', async () => {
  global.__noteModuleNotices = [];
  const originalFetch = global.fetch;
  const fetchCalls = [];
  global.fetch = async (url, options) => {
    fetchCalls.push({ url: String(url), options });
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ current: { temperature_2m: 18.5, extra: 'hidden' }, extra: 'hidden' })
    };
  };
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-modules-script-net-'));
  try {
    const moduleDir = path.join(root, '.note-modules');
    fs.mkdirSync(moduleDir, { recursive: true });
    fs.writeFileSync(path.join(root, 'note.md'), '');
    const weatherScript = {
      ...scriptedModule,
      id: 'weather-script',
      name: '天气脚本',
      view: { html: '<div><span id="temp"></span></div>', script: '1' },
      externalData: {
        purpose: '显示当前城市天气',
        sources: [{
          name: 'Open-Meteo',
          endpoint: 'https://api.open-meteo.com/v1/forecast',
          method: 'GET',
          sends: ['weather_latitude'],
          receives: ['current.temperature_2m'],
          params: { latitude: '{note.weather_latitude}', current: 'temperature_2m' },
          auth: null
        }]
      }
    };
    fs.writeFileSync(path.join(moduleDir, 'weather-script.json'), JSON.stringify(weatherScript, null, 2));
    const { plugin } = await createPlugin(root, { weather_latitude: 31.2 });
    const container = createDomContainer();
    const children = mountModule(plugin, container, 'weather-script');
    const renderer = children[0];
    const module = plugin.moduleById('weather-script');
    const source = module.externalData.sources[0];

    plugin.requestSourceApproval = async () => false;
    await assert.rejects(renderer.requestSourceForScript('Open-Meteo'), /not approved/);
    assert.equal(fetchCalls.length, 0);

    plugin.requestSourceApproval = async () => true;
    await plugin.approveSource('weather-script', source);
    await assert.rejects(renderer.requestSourceForScript('Open-Meteo', { secret: 'x' }), /not listed in sends/);
    const result = await renderer.requestSourceForScript('Open-Meteo', { weather_latitude: 39.9 });
    assert.deepEqual(result, { 'current.temperature_2m': 18.5 });
    assert.equal(fetchCalls.length, 1);
    assert.ok(fetchCalls[0].url.includes('latitude=39.9'));
    assert.ok(fetchCalls[0].url.includes('current=temperature_2m'));
    await assert.rejects(renderer.requestSourceForScript('Missing'), /not declared/);
  } finally {
    global.fetch = originalFetch;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
