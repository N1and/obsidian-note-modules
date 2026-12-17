import { MarkdownRenderChild, Notice, sanitizeHTMLToDom, TFile, requestUrl } from 'obsidian';
import type { MarkdownView } from 'obsidian';
import { buildSourceRequest, ExternalDataSource, extractResponseField, interpolateParams, isValidPropertyName, ModuleDefinition, scopeCss, sanitizeViewHtml, ViewSpec } from './schema';
import { FETCH_TIMEOUT_MS, INSTANCE_DRAG_MIME, LANGUAGE_EVENT, MAX_NETWORK_RESPONSE_BYTES, PROPERTY_REFRESH_DEBOUNCE_MS, SCRIPT_SETTING_EVENT, cloneValue, coerceAttributeValue, errorText, formatDisplayValue, formatTimer, parseAttributeNumber, parseTimerSeconds, resolveEditorLineDrop } from './shared';
import type { EditorLineDrop } from './shared';
import { DeleteInstanceModal } from './modals';
import ScriptSandbox from './script-runtime';
import type NoteModulesPlugin from './plugin';

export default class ModuleRenderer extends MarkdownRenderChild {
  private readonly onState = (event: Event) => {
    const detail = (event as CustomEvent<{ id: string; active: boolean }>).detail;
    if (detail?.id === this.module.id) {
      const updated = this.plugin.moduleById(this.module.id);
      if (updated) this.module = updated;
      else this.module.active = false;
      this.render();
    }
  };

  private readonly onLanguage = () => this.render();
  private readonly onScriptSetting = () => this.render();
  private noteDragDoc: Document | null = null;
  private readonly onNoteDragOver = (event: DragEvent) => this.handleNoteDragOver(event);
  private readonly onNoteDrop = (event: DragEvent) => this.handleNoteDrop(event);
  private module: ModuleDefinition;
  private timers = new Set<number>();
  private values: Record<string, unknown> = {};
  private netValues: Record<string, unknown> = {};
  private refreshers = new Map<string, Array<() => void>>();
  private lastFetch = new Map<string, number>();
  private lastSuccessUrl = new Map<string, string>();
  private requestSeq = new Map<string, number>();
  private autoRefreshTimers = new Map<string, number>();
  private autoRefreshStarted = false;
  private viewSheets: Array<{ doc: Document; sheet: CSSStyleSheet }> = [];
  private sandbox: ScriptSandbox | null = null;
  private scriptErrorShown = false;
  constructor(container: HTMLElement, private readonly plugin: NoteModulesPlugin, private readonly file: TFile, module: ModuleDefinition, private readonly getSection: () => { lineStart: number; lineEnd: number } | null) { super(container); this.module = module; }
  override onload() {
    document.addEventListener(this.plugin.eventName(), this.onState);
    document.addEventListener(LANGUAGE_EVENT, this.onLanguage);
    document.addEventListener(SCRIPT_SETTING_EVENT, this.onScriptSetting);
    this.registerEvent(this.plugin.app.metadataCache.on('changed', file => {
      if (file.path === this.file.path) this.syncFromFrontmatter();
    }));
  }
  override onunload() {
    document.removeEventListener(this.plugin.eventName(), this.onState);
    document.removeEventListener(LANGUAGE_EVENT, this.onLanguage);
    document.removeEventListener(SCRIPT_SETTING_EVENT, this.onScriptSetting);
    this.detachNoteDropListeners();
    this.clearTimers();
    this.clearAutoRefresh();
    this.clearViewStyles();
    this.clearSandbox();
  }

  private clearSandbox() {
    this.sandbox?.destroy();
    this.sandbox = null;
  }

  private clearViewStyles() {
    for (const item of this.viewSheets) {
      const current = item.doc.adoptedStyleSheets;
      if (!current) continue;
      const next = Array.from(current).filter(sheet => sheet !== item.sheet);
      if (next.length !== current.length) item.doc.adoptedStyleSheets = next;
    }
    this.viewSheets = [];
  }

  private applyViewStyles(root: HTMLElement, scope: string, css: string) {
    const scoped = scopeCss(css, `.${scope}`);
    if (!scoped) return;
    const doc = root.ownerDocument;
    const StyleSheetCtor = doc.defaultView?.CSSStyleSheet;
    if (!StyleSheetCtor) return;
    try {
      const sheet = new StyleSheetCtor();
      sheet.replaceSync(scoped);
      doc.adoptedStyleSheets = [...(doc.adoptedStyleSheets ?? []), sheet];
      this.viewSheets.push({ doc, sheet });
    } catch { /* Ignore stylesheets this platform cannot construct. */ }
  }

  private clearTimers() { for (const timer of this.timers) window.clearInterval(timer); this.timers.clear(); }

  private clearAutoRefresh() {
    for (const timer of this.autoRefreshTimers.values()) window.clearTimeout(timer);
    this.autoRefreshTimers.clear();
  }

  private scheduleAutoRefresh(sourceName: string) {
    const existing = this.autoRefreshTimers.get(sourceName);
    if (existing !== undefined) window.clearTimeout(existing);
    const timer = window.setTimeout(() => {
      this.autoRefreshTimers.delete(sourceName);
      void this.requestAndApplySource(sourceName, { automatic: true });
    }, PROPERTY_REFRESH_DEBOUNCE_MS);
    this.autoRefreshTimers.set(sourceName, timer);
  }

  private snapshotFrontmatter(): Record<string, unknown> {
    return { ...(this.plugin.app.metadataCache.getFileCache(this.file)?.frontmatter ?? {}) };
  }

  private read(key: string): unknown {
    if (key.startsWith('net:')) return this.netValues[key];
    return this.values[key];
  }

  private setValue(key: string, value: unknown) {
    this.values[key] = cloneValue(value);
    this.refresh(key);
    this.sandbox?.pushNote(this.values);
  }

  private refresh(key: string) {
    for (const update of this.refreshers.get(key) ?? []) update();
  }

  private bind(key: string, update: () => void) {
    const list = this.refreshers.get(key) ?? [];
    list.push(update);
    this.refreshers.set(key, list);
  }

  private syncFromFrontmatter() {
    const previous = this.values;
    const next = this.snapshotFrontmatter();
    this.values = next;
    for (const key of this.refreshers.keys()) {
      if (!key.startsWith('net:') && JSON.stringify(previous[key]) !== JSON.stringify(next[key])) this.refresh(key);
    }
    this.sandbox?.pushNote(this.values);
    const decl = this.module.externalData;
    if (!decl) return;
    const changed = new Set<string>();
    for (const key of new Set([...Object.keys(previous), ...Object.keys(next)])) {
      if (JSON.stringify(previous[key]) !== JSON.stringify(next[key])) changed.add(key);
    }
    if (!changed.size) return;
    for (const source of decl.sources) {
      if (source.sends.some(prop => changed.has(prop))) this.scheduleAutoRefresh(source.name);
    }
  }

  private clearSourceValues(source: ExternalDataSource) {
    for (const path of source.receives) {
      const key = `net:${source.name}:${path}`;
      this.netValues[key] = undefined;
      this.refresh(key);
    }
    this.lastSuccessUrl.delete(source.name);
  }

  private async writeProperty(key: string, value: unknown): Promise<boolean> {
    try {
      await this.plugin.app.fileManager.processFrontMatter(this.file, (frontmatter: Record<string, unknown>) => { frontmatter[key] = cloneValue(value); });
    } catch (error) {
      new Notice(this.plugin.t('updatePropertyFailed', { key, error: errorText(error) }));
      this.refresh(key);
      return false;
    }
    this.setValue(key, value);
    return true;
  }

  private async mutateProperty(key: string, update: (current: unknown) => unknown): Promise<{ ok: boolean; value?: unknown }> {
    let next: unknown;
    try {
      await this.plugin.app.fileManager.processFrontMatter(this.file, (frontmatter: Record<string, unknown>) => {
        next = update(frontmatter[key]);
        frontmatter[key] = next;
      });
    } catch (error) {
      new Notice(this.plugin.t('updatePropertyFailed', { key, error: errorText(error) }));
      this.refresh(key);
      return { ok: false };
    }
    this.setValue(key, next);
    return { ok: true, value: next };
  }

  render() {
    const root = this.containerEl;
    this.clearViewStyles();
    this.clearSandbox();
    this.scriptErrorShown = false;
    root.empty();
    this.clearTimers();
    this.clearAutoRefresh();
    this.refreshers.clear();
    if (!this.module.active) { root.createEl('p', { text: this.plugin.t('moduleInactive') }); return; }
    this.values = this.snapshotFrontmatter();
    root.addClass('note-modules-module');
    root.setAttribute('data-note-module-instance', this.module.id);
    const t = this.plugin.t;
    const header = root.createDiv({ cls: 'note-modules-instance-header' });
    const dragHandle = header.createSpan({ cls: 'note-modules-instance-drag', text: '⠿' });
    dragHandle.setAttribute('role', 'button');
    dragHandle.setAttribute('tabindex', '0');
    dragHandle.setAttribute('aria-label', t('dragInstance'));
    dragHandle.setAttribute('title', t('dragInstance'));
    this.bindInstanceDrag(root, dragHandle);
    header.createEl('strong', { cls: 'note-modules-instance-title', text: this.module.name });
    const remove = header.createEl('button', { text: t('deleteInstance'), cls: 'note-modules-instance-delete' });
    remove.setAttribute('aria-label', t('deleteInstanceAria'));
    remove.addEventListener('click', () => new DeleteInstanceModal(this.plugin.app, this.plugin.t, this.file, this.module, async removeData => {
      await this.plugin.removeInstance(this.file, this.getSection(), this.module, removeData);
    }).open());
    this.renderView(root, this.module.view);
  }

  private isDropAfter(root: HTMLElement, event: DragEvent): boolean {
    if (typeof root.getBoundingClientRect !== 'function') return false;
    const rect = root.getBoundingClientRect();
    return rect.height > 0 && event.clientY > rect.top + rect.height / 2;
  }

  private attachNoteDropListeners(doc: Document) {
    this.detachNoteDropListeners();
    this.noteDragDoc = doc;
    doc.addEventListener('dragover', this.onNoteDragOver, true);
    doc.addEventListener('drop', this.onNoteDrop, true);
  }

  private detachNoteDropListeners() {
    if (!this.noteDragDoc) return;
    this.noteDragDoc.removeEventListener('dragover', this.onNoteDragOver, true);
    this.noteDragDoc.removeEventListener('drop', this.onNoteDrop, true);
    this.noteDragDoc = null;
  }

  private resolveNoteDropTarget(event: DragEvent): { view: MarkdownView; drop: EditorLineDrop } | null {
    const drag = this.plugin.instanceDrag;
    if (!drag || drag.filePath !== this.file.path) return null;
    const view = this.plugin.findMarkdownView(this.file.path);
    if (!view) return null;
    const target = event.target as Element | null;
    const container = (view as unknown as { containerEl?: HTMLElement }).containerEl;
    if (container && target && typeof container.contains === 'function' && !container.contains(target)) return null;
    const drop = resolveEditorLineDrop(view, event.clientX, event.clientY);
    return drop ? { view, drop } : null;
  }

  private handleNoteDragOver(event: DragEvent) {
    const drag = this.plugin.instanceDrag;
    if (!drag || drag.filePath !== this.file.path) return;
    const target = event.target as Element | null;
    const closest = target && typeof target.closest === 'function' ? target.closest.bind(target) : null;
    if (closest?.('.note-modules-module, .metadata-container, .frontmatter-container, .cm-gutters')) {
      this.plugin.stopDragAutoScroll();
      this.plugin.clearInstanceLineIndicator();
      return;
    }
    const resolved = this.resolveNoteDropTarget(event);
    if (!resolved) {
      this.plugin.stopDragAutoScroll();
      this.plugin.clearInstanceLineIndicator();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    this.plugin.showInstanceLineIndicator(resolved.drop);
    this.plugin.updateDragAutoScroll(drag.element.ownerDocument, resolved.view, event.clientX, event.clientY, (x, y) => {
      const active = this.plugin.instanceDrag;
      if (!active || active.filePath !== this.file.path) return;
      const view = this.plugin.findMarkdownView(this.file.path);
      if (!view) { this.plugin.clearInstanceLineIndicator(); return; }
      const drop = resolveEditorLineDrop(view, x, y);
      if (drop) this.plugin.showInstanceLineIndicator(drop);
      else this.plugin.clearInstanceLineIndicator();
    });
  }

  private handleNoteDrop(event: DragEvent) {
    const drag = this.plugin.instanceDrag;
    if (!drag || drag.filePath !== this.file.path) return;
    const target = event.target as Element | null;
    const closest = target && typeof target.closest === 'function' ? target.closest.bind(target) : null;
    if (closest?.('.note-modules-module, .metadata-container, .frontmatter-container, .cm-gutters')) {
      this.plugin.stopDragAutoScroll();
      this.plugin.clearInstanceLineIndicator();
      return;
    }
    const resolved = this.resolveNoteDropTarget(event);
    if (!resolved) {
      this.plugin.stopDragAutoScroll();
      this.plugin.clearInstanceLineIndicator();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const draggedSection = drag.getSection();
    this.detachNoteDropListeners();
    this.plugin.endInstanceDrag(drag.element);
    if (!draggedSection) { new Notice(this.plugin.t('instanceMoveFailed')); return; }
    void this.plugin.moveInstanceToLine(this.file, draggedSection, resolved.drop.line);
  }

  private bindInstanceDrag(root: HTMLElement, handle: HTMLElement) {
    handle.draggable = true;
    handle.addEventListener('dragstart', event => {
      root.classList.add('is-dragging');
      this.plugin.beginInstanceDrag({ filePath: this.file.path, element: root, getSection: this.getSection });
      this.attachNoteDropListeners(root.ownerDocument);
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData(INSTANCE_DRAG_MIME, JSON.stringify({ id: this.module.id }));
      }
    });
    handle.addEventListener('dragend', () => {
      this.detachNoteDropListeners();
      root.classList.remove('is-dragging', 'note-modules-instance-drop-before', 'note-modules-instance-drop-after');
      this.plugin.endInstanceDrag(root);
    });
    root.addEventListener('dragover', event => {
      const drag = this.plugin.instanceDrag;
      if (!drag || drag.element === root || drag.filePath !== this.file.path) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      root.classList.remove('note-modules-instance-drop-before', 'note-modules-instance-drop-after');
      root.classList.add(this.isDropAfter(root, event) ? 'note-modules-instance-drop-after' : 'note-modules-instance-drop-before');
      this.plugin.setInstanceDropTarget(root);
    });
    root.addEventListener('dragleave', event => {
      const related = event.relatedTarget as Node | null;
      if (related && root.contains(related)) return;
      root.classList.remove('note-modules-instance-drop-before', 'note-modules-instance-drop-after');
      if (this.plugin.instanceDropTarget === root) this.plugin.setInstanceDropTarget(null);
    });
    root.addEventListener('drop', event => {
      const drag = this.plugin.instanceDrag;
      if (!drag || drag.element === root || drag.filePath !== this.file.path) return;
      event.preventDefault();
      event.stopPropagation();
      const placeBefore = !this.isDropAfter(root, event);
      const draggedSection = drag.getSection();
      const targetSection = this.getSection();
      this.detachNoteDropListeners();
      this.plugin.endInstanceDrag(drag.element);
      root.classList.remove('note-modules-instance-drop-before', 'note-modules-instance-drop-after');
      if (!draggedSection || !targetSection) { new Notice(this.plugin.t('instanceMoveFailed')); return; }
      void this.plugin.reorderInstance(this.file, draggedSection, targetSection, placeBefore);
    });
  }

  private renderView(root: HTMLElement, view: ViewSpec) {
    if (view.script) {
      if (!this.plugin.allowScripts) {
        const blocked = root.createDiv({ cls: 'note-modules-view note-modules-script-view' });
        blocked.createEl('p', { text: this.plugin.t('scriptModuleDisabled'), cls: 'note-modules-script-disabled' });
        return;
      }
      this.renderScriptView(root, view);
      return;
    }
    const scope = `note-modules-scope-${Math.random().toString(36).slice(2, 10)}`;
    if (view.css && view.css.trim()) this.applyViewStyles(root, scope, view.css);
    const viewEl = root.createDiv({ cls: `note-modules-view ${scope}` });
    viewEl.appendChild(sanitizeHTMLToDom(sanitizeViewHtml(view.html)));
    if (!viewEl.children.length && !(viewEl.textContent ?? '').trim()) {
      viewEl.createEl('p', { text: this.plugin.t('emptyView') });
      return;
    }
    this.bindViewElements(viewEl);
    this.setupViewTimers(viewEl);
    const decl = this.module.externalData;
    if (decl?.refresh?.onOpen && !this.autoRefreshStarted) {
      this.autoRefreshStarted = true;
      for (const source of decl.sources) void this.requestAndApplySource(source.name);
    }
  }

  private renderScriptView(root: HTMLElement, view: ViewSpec) {
    const wrapper = root.createDiv({ cls: 'note-modules-view note-modules-script-view' });
    const sandbox = new ScriptSandbox({
      doc: root.ownerDocument,
      container: wrapper,
      view,
      title: this.module.name,
      themeElement: wrapper,
      permissions: this.module.permissions ?? [],
      readNote: () => ({ ...this.values }),
      writeNote: (key, value) => this.writeProperty(key, value),
      readStorage: async key => this.plugin.getScriptStorage(this.module.id, this.file.path, key),
      writeStorage: (key, value) => this.plugin.setScriptStorage(this.module.id, this.file.path, key, value),
      fetchSource: (sourceName, params) => this.requestSourceForScript(sourceName, params),
      notify: message => new Notice(message),
      onError: message => this.handleScriptError(message)
    });
    this.sandbox = sandbox;
    sandbox.mount();
  }

  private handleScriptError(message: string) {
    if (this.scriptErrorShown) return;
    this.scriptErrorShown = true;
    new Notice(this.plugin.t('scriptRuntimeError', { module: this.module.name, error: message }));
  }

  private isNetBindingDeclared(sourceName: string, path: string): boolean {
    const decl = this.module.externalData;
    if (!decl) return false;
    const source = decl.sources.find(item => item.name === sourceName);
    return Boolean(source && source.receives.includes(path));
  }

  private parseBindingKey(raw: string): string | null {
    const value = raw.trim();
    if (!value) return null;
    if (value.startsWith('net:')) {
      const rest = value.slice(4);
      const separator = rest.indexOf(':');
      if (separator <= 0) return null;
      const sourceName = rest.slice(0, separator);
      const path = rest.slice(separator + 1);
      return this.isNetBindingDeclared(sourceName, path) ? `net:${sourceName}:${path}` : null;
    }
    return isValidPropertyName(value) ? value : null;
  }

  private bindViewElements(viewEl: HTMLElement) {
    const bindElements = Array.from(viewEl.querySelectorAll<HTMLElement>('[data-bind]'));
    for (const el of bindElements) {
      const key = this.parseBindingKey(el.getAttribute('data-bind') ?? '');
      if (!key) continue;
      if (key.startsWith('net:')) {
        const update = () => { el.textContent = formatDisplayValue(this.read(key)); };
        update();
        this.bind(key, update);
        continue;
      }
      this.bindFormElement(el, key);
    }
    const conditionalElements = Array.from(viewEl.querySelectorAll<HTMLElement>('[data-if],[data-if-not]'));
    for (const el of conditionalElements) {
      const key = this.parseBindingKey(el.getAttribute('data-if') ?? el.getAttribute('data-if-not') ?? '');
      if (!key) continue;
      const negate = el.hasAttribute('data-if-not');
      const expected = el.getAttribute('data-if-value');
      const update = () => {
        const value = this.read(key);
        let visible: boolean;
        if (expected !== null) {
          const matches = formatDisplayValue(value) === expected;
          visible = negate ? !matches : matches;
        } else {
          const truthy = Array.isArray(value) ? value.length > 0 : Boolean(value);
          visible = negate ? !truthy : truthy;
        }
        el.setCssStyles({ display: visible ? '' : 'none' });
      };
      update();
      this.bind(key, update);
    }
    const actionElements = Array.from(viewEl.querySelectorAll<HTMLElement>('[data-action]'));
    for (const el of actionElements) {
      const action = (el.getAttribute('data-action') ?? '').trim().toLowerCase();
      if (action === 'increment' || action === 'reset' || action === 'set' || action === 'toggle') {
        const target = (el.getAttribute('data-target') ?? '').trim();
        if (!isValidPropertyName(target)) continue;
        el.addEventListener('click', () => { void this.runViewDataAction(action, target, el); });
      } else if (action === 'notify') {
        el.addEventListener('click', () => { new Notice(el.getAttribute('data-message') ?? this.plugin.t('done')); });
      } else if (action === 'fetch') {
        const sourceName = (el.getAttribute('data-source') ?? '').trim();
        if (sourceName) el.addEventListener('click', () => { void this.handleFetchClick(sourceName, el); });
      }
    }
  }

  private bindFormElement(el: HTMLElement, prop: string) {
    const tag = el.tagName.toLowerCase();
    const itemAttr = el.getAttribute('data-item');
    if (tag === 'input') {
      const input = el as HTMLInputElement;
      const type = (el.getAttribute('type') ?? 'text').toLowerCase();
      if (type === 'checkbox') {
        const update = () => {
          const value = this.read(prop);
          input.checked = itemAttr !== null ? (Array.isArray(value) && value.includes(itemAttr)) : Boolean(value);
        };
        update();
        this.bind(prop, update);
        input.addEventListener('change', () => { void this.onCheckboxChange(prop, input, itemAttr); });
        return;
      }
      if (type === 'radio') {
        const radioValue = el.getAttribute('value') ?? 'on';
        const update = () => { input.checked = formatDisplayValue(this.read(prop)) === radioValue; };
        update();
        this.bind(prop, update);
        input.addEventListener('change', () => { if (input.checked) void this.writeProperty(prop, radioValue); });
        return;
      }
      if (type === 'number' || type === 'range') {
        const update = () => {
          const value = this.read(prop);
          input.value = typeof value === 'number' && Number.isFinite(value) ? String(value) : (typeof value === 'string' && value.trim() !== '' ? value : '');
        };
        update();
        this.bind(prop, update);
        input.addEventListener('change', () => { void this.onNumberInputChange(prop, input, type); });
        return;
      }
      const update = () => { input.value = formatDisplayValue(this.read(prop)); };
      update();
      this.bind(prop, update);
      input.addEventListener('change', () => { void this.writeProperty(prop, input.value); });
      return;
    }
    if (tag === 'select') {
      const select = el as HTMLSelectElement;
      const options = Array.from(select.querySelectorAll<HTMLOptionElement>('option'));
      const multiple = select.hasAttribute('multiple');
      const optionValue = (option: HTMLOptionElement) => option.getAttribute('value') ?? option.textContent ?? '';
      const update = () => {
        const value = this.read(prop);
        if (multiple) {
          const values = Array.isArray(value) ? value.map(String) : [];
          for (const option of options) option.selected = values.includes(optionValue(option));
        } else {
          const targetValue = formatDisplayValue(value);
          for (const option of options) option.selected = optionValue(option) === targetValue;
        }
      };
      update();
      this.bind(prop, update);
      select.addEventListener('change', () => {
        const selected = options.filter(option => option.selected).map(optionValue);
        void this.writeProperty(prop, multiple ? selected : (selected[0] ?? ''));
      });
      return;
    }
    if (tag === 'progress' || tag === 'meter') {
      const update = () => {
        const value = this.read(prop);
        const numeric = typeof value === 'number' && Number.isFinite(value) ? value : 0;
        const max = parseAttributeNumber(el, 'max') ?? 1;
        const min = tag === 'meter' ? (parseAttributeNumber(el, 'min') ?? 0) : 0;
        const clamped = Math.max(min, Math.min(numeric, max));
        el.setAttribute('value', String(clamped));
        (el as HTMLProgressElement).value = clamped;
      };
      update();
      this.bind(prop, update);
      return;
    }
    const update = () => { el.textContent = formatDisplayValue(this.read(prop)); };
    update();
    this.bind(prop, update);
  }

  private async onCheckboxChange(prop: string, input: HTMLInputElement, item: string | null) {
    if (item !== null) {
      const current = this.read(prop);
      const list = Array.isArray(current) ? current.filter((value): value is string => typeof value === 'string') : [];
      const next = input.checked ? Array.from(new Set([...list, item])) : list.filter(value => value !== item);
      await this.writeProperty(prop, next);
    } else {
      await this.writeProperty(prop, input.checked);
    }
  }

  private async onNumberInputChange(prop: string, input: HTMLInputElement, type: string) {
    const raw = input.value;
    if (raw.trim() === '') {
      input.value = '';
      if (type === 'number') await this.writeProperty(prop, null);
      return;
    }
    const value = Number(raw);
    const min = parseAttributeNumber(input, 'min');
    const max = parseAttributeNumber(input, 'max');
    if (!Number.isFinite(value) || (min !== undefined && value < min) || (max !== undefined && value > max)) {
      new Notice(this.plugin.t('enterValidValue', { prop }));
      this.refresh(prop);
      return;
    }
    await this.writeProperty(prop, value);
  }

  private async runViewDataAction(action: string, target: string, el: HTMLElement) {
    const itemAttr = el.getAttribute('data-item');
    const hasDisplay = (this.refreshers.get(target)?.length ?? 0) > 0;
    if (action === 'increment') {
      const step = parseAttributeNumber(el, 'data-step') ?? 1;
      const result = await this.mutateProperty(target, current => (typeof current === 'number' && Number.isFinite(current) ? current : 0) + step);
      if (result.ok && !hasDisplay) new Notice(this.plugin.t('valueIsNow', { target, value: String(result.value) }));
      return;
    }
    if (action === 'reset') {
      const ok = await this.writeProperty(target, 0);
      if (ok && !hasDisplay) new Notice(this.plugin.t('resetToZero', { target }));
      return;
    }
    if (action === 'set') {
      const next = coerceAttributeValue(el.getAttribute('data-value'));
      const ok = await this.writeProperty(target, next);
      if (ok && !hasDisplay) new Notice(this.plugin.t('valueIsNow', { target, value: formatDisplayValue(next) }));
      return;
    }
    if (action === 'toggle') {
      if (itemAttr !== null) {
        const current = this.read(target);
        const list = Array.isArray(current) ? current.filter((value): value is string => typeof value === 'string') : [];
        const next = list.includes(itemAttr) ? list.filter(value => value !== itemAttr) : [...list, itemAttr];
        const ok = await this.writeProperty(target, next);
        if (ok && !hasDisplay) new Notice(this.plugin.t('targetUpdated', { target }));
      } else {
        const next = !this.read(target);
        const ok = await this.writeProperty(target, next);
        if (ok && !hasDisplay) new Notice(this.plugin.t('toggleNow', { target, state: this.plugin.t(next ? 'toggleOn' : 'toggleOff') }));
      }
    }
  }

  private setupViewTimers(viewEl: HTMLElement) {
    interface TimerState { duration: number; remaining: number; interval?: number; displays: HTMLElement[]; toggles: HTMLElement[]; }
    const states = new Map<string, TimerState>();
    const keyFor = (el: HTMLElement) => (el.getAttribute('data-timer-key') ?? 'default').trim() || 'default';
    const displayElements = Array.from(viewEl.querySelectorAll<HTMLElement>('[data-timer]'));
    for (const el of displayElements) {
      const duration = parseTimerSeconds(el.getAttribute('data-timer'));
      if (duration === null) continue;
      const key = keyFor(el);
      let state = states.get(key);
      if (!state) { state = { duration, remaining: duration, displays: [], toggles: [] }; states.set(key, state); }
      state.displays.push(el);
    }
    if (!states.size) return;
    const draw = (state: TimerState) => {
      const label = formatTimer(state.remaining);
      for (const display of state.displays) display.textContent = label;
      const running = state.interval !== undefined;
      for (const toggle of state.toggles) {
        const startLabel = toggle.getAttribute('data-label-start') ?? this.plugin.t('timerStart');
        const pauseLabel = toggle.getAttribute('data-label-pause') ?? this.plugin.t('timerPause');
        const resumeLabel = toggle.getAttribute('data-label-resume') ?? this.plugin.t('timerResume');
        toggle.textContent = running ? pauseLabel : (state.remaining < state.duration ? resumeLabel : startLabel);
      }
    };
    const stop = (state: TimerState) => {
      if (state.interval !== undefined) {
        window.clearInterval(state.interval);
        this.timers.delete(state.interval);
        state.interval = undefined;
      }
    };
    const controlElements = Array.from(viewEl.querySelectorAll<HTMLElement>('[data-action="timer-toggle"],[data-action="timer-reset"]'));
    for (const el of controlElements) {
      const action = (el.getAttribute('data-action') ?? '').trim().toLowerCase();
      const state = states.get(keyFor(el));
      if (!state) continue;
      if (action === 'timer-toggle') {
        state.toggles.push(el);
        el.addEventListener('click', () => {
          if (state.interval !== undefined) { stop(state); draw(state); return; }
          if (state.remaining <= 0) state.remaining = state.duration;
          state.interval = window.setInterval(() => {
            state.remaining = Math.max(0, state.remaining - 1);
            if (state.remaining === 0) {
              stop(state);
              new Notice(el.getAttribute('data-message') ?? this.plugin.t('timerFinished'));
            }
            draw(state);
          }, 1000);
          this.timers.add(state.interval);
          draw(state);
        });
      } else {
        el.addEventListener('click', () => { stop(state); state.remaining = state.duration; draw(state); });
      }
    }
    for (const state of states.values()) draw(state);
  }

  private async requestSourceForScript(sourceName: string, overrides?: Record<string, unknown>): Promise<Record<string, unknown>> {
    const decl = this.plugin.moduleById(this.module.id)?.externalData ?? this.module.externalData;
    if (!decl) throw new Error(this.plugin.t('noExternalData'));
    const source = decl.sources.find(item => item.name === sourceName);
    if (!source) throw new Error(this.plugin.t('sourceNotDeclared', { source: sourceName }));
    const overrideValues = new Map<string, string>();
    if (overrides) {
      for (const [key, value] of Object.entries(overrides)) {
        if (!source.sends.includes(key)) throw new Error(`Parameter "${key}" is not listed in sends for source "${sourceName}".`);
        if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
          throw new Error(`Parameter "${key}" must be a string, number, or boolean.`);
        }
        const text = String(value);
        if (text.length > 500) throw new Error(`Parameter "${key}" is longer than 500 characters.`);
        overrideValues.set(key, text);
      }
    }
    const params = interpolateParams(source.params, prop => overrideValues.has(prop) ? overrideValues.get(prop) : this.read(prop));
    const request = buildSourceRequest(source, params);
    if (!this.plugin.isSourceApproved(this.module.id, source)) {
      const approved = await this.plugin.requestSourceApproval(this.module, source, {
        method: request.method,
        url: request.url,
        body: request.body,
        sends: [...source.sends],
        receives: [...source.receives],
        purpose: decl.purpose
      });
      if (!approved) throw new Error(this.plugin.t('networkNotApproved', { source: sourceName }));
    }
    const headers: Record<string, string> = { ...request.headers };
    if (source.auth) {
      const secret = this.plugin.getSecret(source.auth.secretRef);
      if (!secret) throw new Error(this.plugin.t('missingSecret', { secret: source.auth.secretRef, source: source.name }));
      headers[source.auth.name] = `${source.auth.prefix ?? ''}${secret}`;
    }
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await Promise.race([
        requestUrl({
          url: request.url,
          method: request.method,
          headers,
          ...(request.body !== undefined ? { body: request.body } : {}),
          throw: false
        }),
        new Promise<never>((_, reject) => {
          controller.signal.addEventListener('abort', () => reject(new Error(this.plugin.t('errorRequestTimeout'))), { once: true });
        })
      ]);
      if (response.status < 200 || response.status >= 300) throw new Error(`HTTP ${response.status}`);
      if (response.arrayBuffer.byteLength > MAX_NETWORK_RESPONSE_BYTES) throw new Error(this.plugin.t('errorResponseTooLarge'));
      let payload: unknown;
      try { payload = JSON.parse(response.text); } catch { throw new Error(this.plugin.t('errorResponseNotJson')); }
      const fields: Record<string, unknown> = {};
      for (const path of source.receives) fields[path] = extractResponseField(payload, path);
      return fields;
    } finally {
      window.clearTimeout(timeoutId);
    }
  }

  private async handleFetchClick(sourceName: string, el: HTMLElement) {
    const button = el as HTMLButtonElement;
    if (button.disabled) return;
    button.disabled = true;
    try { await this.requestAndApplySource(sourceName); } catch (error) {
      new Notice(this.plugin.t('fetchFailed', { source: sourceName, error: errorText(error) }));
    } finally { button.disabled = false; }
  }

  private async requestAndApplySource(sourceName: string, options: { automatic?: boolean } = {}) {
    const automatic = options.automatic === true;
    const decl = this.plugin.moduleById(this.module.id)?.externalData ?? this.module.externalData;
    if (!decl) { if (!automatic) new Notice(this.plugin.t('noExternalData')); return; }
    const source = decl.sources.find(item => item.name === sourceName);
    if (!source) { if (!automatic) new Notice(this.plugin.t('sourceNotDeclared', { source: sourceName })); return; }
    if (automatic) {
      if (!this.plugin.isSourceApproved(this.module.id, source)) return;
      const missing = source.sends.some(prop => {
        const value = this.read(prop);
        return value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
      });
      if (missing) { this.clearSourceValues(source); return; }
    }
    const minInterval = decl.refresh?.minIntervalSeconds ?? 300;
    const last = this.lastFetch.get(source.name) ?? 0;
    if (!automatic && last > 0 && Date.now() - last < minInterval * 1000) {
      const wait = Math.ceil((minInterval * 1000 - (Date.now() - last)) / 1000);
      new Notice(this.plugin.t('refreshWait', { seconds: wait, source: source.name }));
      return;
    }
    const params = interpolateParams(source.params, prop => this.read(prop));
    const request = buildSourceRequest(source, params);
    if (automatic && this.lastSuccessUrl.get(source.name) === request.url) return;
    if (!this.plugin.isSourceApproved(this.module.id, source)) {
      const approved = await this.plugin.requestSourceApproval(this.module, source, {
        method: request.method,
        url: request.url,
        body: request.body,
        sends: [...source.sends],
        receives: [...source.receives],
        purpose: decl.purpose
      });
      if (!approved) return;
    }
    const headers: Record<string, string> = { ...request.headers };
    if (source.auth) {
      const secret = this.plugin.getSecret(source.auth.secretRef);
      if (!secret) {
        new Notice(this.plugin.t('missingSecret', { secret: source.auth.secretRef, source: source.name }));
        return;
      }
      headers[source.auth.name] = `${source.auth.prefix ?? ''}${secret}`;
    }
    const seq = (this.requestSeq.get(source.name) ?? 0) + 1;
    this.requestSeq.set(source.name, seq);
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await Promise.race([
        requestUrl({
          url: request.url,
          method: request.method,
          headers,
          ...(request.body !== undefined ? { body: request.body } : {}),
          throw: false
        }),
        new Promise<never>((_, reject) => {
          controller.signal.addEventListener('abort', () => reject(new Error(this.plugin.t('errorRequestTimeout'))), { once: true });
        })
      ]);
      if (response.status < 200 || response.status >= 300) throw new Error(`HTTP ${response.status}`);
      if (response.arrayBuffer.byteLength > MAX_NETWORK_RESPONSE_BYTES) throw new Error(this.plugin.t('errorResponseTooLarge'));
      const text = response.text;
      let payload: unknown;
      try { payload = JSON.parse(text); } catch { throw new Error(this.plugin.t('errorResponseNotJson')); }
      if (this.requestSeq.get(source.name) !== seq) return;
      for (const path of source.receives) {
        const key = `net:${source.name}:${path}`;
        this.netValues[key] = extractResponseField(payload, path);
        this.refresh(key);
      }
      this.lastFetch.set(source.name, Date.now());
      this.lastSuccessUrl.set(source.name, request.url);
    } catch (error) {
      if (this.requestSeq.get(source.name) === seq) {
        new Notice(this.plugin.t('fetchFailed', { source: source.name, error: errorText(error) }));
      }
    } finally {
      window.clearTimeout(timeoutId);
    }
  }
}
