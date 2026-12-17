import { MarkdownPostProcessorContext, MarkdownView, Notice, Plugin, TFile, WorkspaceLeaf } from 'obsidian';
import { countModuleBlocks, duplicateModule, ExternalDataDeclaration, ExternalDataSource, insertModuleBlockAtLine, isModuleFilePath, MODULE_BLOCK_LANGUAGE, MODULE_FOLDER, ModuleBlockMoveResult, ModuleBlockRange, ModuleDefinition, moduleFilePath, moveModuleBlock, moveModuleBlockToLine, parseModuleFile, removeModuleBlocks, serializeModule, validateModule } from './schema';
import { isScriptStorageKey, MAX_SCRIPT_STORAGE_KEYS } from './script-runtime';
import agentSkillText from '../skills/note-modules/SKILL.md';
import { SAMPLE_MODULE } from './sample-module';
import { LanguagePreference, Locale, MessageKey, MessageParams, resolveLocale, translate } from './i18n';
import { AGENT_SKILL_PATHS, computeTextChange, DRAG_MIME, EXAMPLE_NOTE_PATH, getEditorScroller, LANGUAGE_EVENT, MODULE_EVENT, MODULE_POLL_INTERVAL_MS, SCRIPT_SETTING_EVENT, textPosition, VIEW_TYPE, errorText, moduleBlock, modulePropertyPaths, parseLanguagePreference, parseModuleRefId, resolveEditorLineDrop } from './shared';
import type { EditorLineDrop, InstanceDragState, SourceConsent, SourcePreview, StoredData } from './shared';
import ModuleRenderer from './renderer';
import ModuleManagerView from './manager-view';
import NoteModulesSettingTab from './settings-tab';
import QuickStartTour from './tour';
import { FetchConsentModal } from './modals';

export default class NoteModulesPlugin extends Plugin {
  private data: StoredData = { secrets: {}, consents: {}, moduleOrder: [], scriptStorage: {}, language: 'auto', allowScripts: false, quickStartSeen: false, sampleModuleSeeded: false, exampleNoteSeeded: false };
  private tour: QuickStartTour | null = null;
  private fileModules: ModuleDefinition[] = [];
  private fileModulePaths = new Map<string, string>();
  private fileErrors: string[] = [];
  private moduleSignature = '';
  private moduleRefreshing = false;
  private approvalPrompts = new Map<string, Promise<boolean>>();
  instanceDrag: InstanceDragState | null = null;
  instanceDropTarget: HTMLElement | null = null;
  moduleDragState: { id: string; element: HTMLElement; doc: Document } | null = null;
  private moduleDropHandled = false;
  private instanceLineIndicator: HTMLElement | null = null;
  private dragAutoScroll: { doc: Document; view: MarkdownView; x: number; y: number; refresh: (x: number, y: number) => void; raf: number | null } | null = null;

  beginInstanceDrag(state: InstanceDragState) {
    this.clearInstanceDrag();
    this.instanceDrag = state;
  }

  showInstanceLineIndicator(drop: EditorLineDrop, doc?: Document) {
    const targetDoc = doc ?? this.instanceDrag?.element.ownerDocument;
    if (!targetDoc?.body) return;
    if (!this.instanceLineIndicator || this.instanceLineIndicator.ownerDocument !== targetDoc) {
      this.instanceLineIndicator?.remove();
      this.instanceLineIndicator = targetDoc.body.createDiv({ cls: 'note-modules-instance-drop-line' });
    }
    this.instanceLineIndicator.setCssStyles({
      left: `${Math.max(0, drop.left)}px`,
      top: `${Math.max(0, drop.top - 1)}px`,
      width: `${Math.max(24, drop.width)}px`
    });
  }

  clearInstanceLineIndicator() {
    this.instanceLineIndicator?.remove();
    this.instanceLineIndicator = null;
  }

  setInstanceDropTarget(target: HTMLElement | null) {
    if (this.instanceDropTarget === target) return;
    this.instanceDropTarget?.classList.remove('note-modules-instance-drop-before', 'note-modules-instance-drop-after');
    this.instanceDropTarget = target;
  }

  endInstanceDrag(element?: HTMLElement) {
    if (element && this.instanceDrag?.element !== element) return;
    this.instanceDrag?.element.classList.remove('is-dragging');
    this.instanceDrag = null;
    this.stopDragAutoScroll();
    this.setInstanceDropTarget(null);
    this.clearInstanceLineIndicator();
  }

  updateDragAutoScroll(doc: Document, view: MarkdownView, x: number, y: number, refresh: (x: number, y: number) => void) {
    if (this.dragAutoScroll) {
      this.dragAutoScroll.doc = doc;
      this.dragAutoScroll.view = view;
      this.dragAutoScroll.x = x;
      this.dragAutoScroll.y = y;
      this.dragAutoScroll.refresh = refresh;
      return;
    }
    this.dragAutoScroll = { doc, view, x, y, refresh, raf: null };
    const win = doc.defaultView ?? window;
    if (typeof win.requestAnimationFrame === 'function') {
      this.dragAutoScroll.raf = win.requestAnimationFrame(this.handleDragAutoScroll);
    }
  }

  stopDragAutoScroll() {
    const state = this.dragAutoScroll;
    if (!state) return;
    const win = state.doc.defaultView ?? window;
    if (state.raf !== null && typeof win.cancelAnimationFrame === 'function') win.cancelAnimationFrame(state.raf);
    this.dragAutoScroll = null;
  }

  private readonly handleDragAutoScroll = () => {
    const state = this.dragAutoScroll;
    if (!state) return;
    const win = state.doc.defaultView ?? window;
    state.raf = typeof win.requestAnimationFrame === 'function' ? win.requestAnimationFrame(this.handleDragAutoScroll) : null;
    const scroller = getEditorScroller(state.view);
    if (!scroller || typeof scroller.getBoundingClientRect !== 'function') return;
    const rect = scroller.getBoundingClientRect();
    if (!rect || rect.height <= 0) return;
    if (state.x < rect.left || state.x > rect.right) return;
    const edge = Math.min(72, Math.max(32, rect.height * 0.2));
    let delta = 0;
    if (state.y >= rect.top - edge && state.y < rect.top + edge) {
      const ratio = Math.max(0, Math.min(1, (rect.top + edge - state.y) / (2 * edge)));
      delta = -Math.max(4, Math.round(ratio * 28));
    } else if (state.y <= rect.bottom + edge && state.y > rect.bottom - edge) {
      const ratio = Math.max(0, Math.min(1, (state.y - (rect.bottom - edge)) / (2 * edge)));
      delta = Math.max(4, Math.round(ratio * 28));
    }
    if (delta === 0) return;
    const before = scroller.scrollTop;
    scroller.scrollTop = before + delta;
    if (scroller.scrollTop !== before) state.refresh(state.x, state.y);
  };

  beginModuleDrag(moduleId: string, element: HTMLElement) {
    if (!this.moduleById(moduleId)?.active) return;
    const doc = element.ownerDocument;
    if (!doc) return;
    this.endModuleDrag();
    this.moduleDragState = { id: moduleId, element, doc };
    element.classList.add('is-dragging');
    doc.addEventListener('dragover', this.handleModuleDragOver, true);
    doc.addEventListener('drop', this.handleModuleDragDrop, true);
  }

  endModuleDrag(element?: HTMLElement) {
    const drag = this.moduleDragState;
    if (!drag) return;
    if (element && drag.element !== element) return;
    drag.element.classList.remove('is-dragging');
    drag.doc.removeEventListener('dragover', this.handleModuleDragOver, true);
    drag.doc.removeEventListener('drop', this.handleModuleDragDrop, true);
    this.moduleDragState = null;
    this.stopDragAutoScroll();
    this.clearInstanceLineIndicator();
  }

  private findMarkdownViewAt(target: Element | null): MarkdownView | null {
    if (!target) return null;
    for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
      const view = leaf.view;
      if (!(view instanceof MarkdownView)) continue;
      const container = (view as unknown as { containerEl?: HTMLElement }).containerEl;
      if (container && typeof container.contains === 'function' && container.contains(target)) return view;
    }
    return null;
  }

  private resolveModuleNoteDropAt(target: Element | null, clientX: number, clientY: number): { view: MarkdownView; drop: EditorLineDrop } | null {
    const view = this.findMarkdownViewAt(target);
    if (!view) return null;
    const closest = target && typeof target.closest === 'function' ? target.closest.bind(target) : null;
    if (closest?.('.metadata-container, .frontmatter-container, .cm-gutters')) return null;
    const drop = resolveEditorLineDrop(view, clientX, clientY);
    if (!drop) return null;
    return { view, drop };
  }

  private readonly handleModuleDragOver = (event: DragEvent) => {
    const drag = this.moduleDragState;
    if (!drag) return;
    const resolved = this.resolveModuleNoteDropAt(event.target as Element | null, event.clientX, event.clientY);
    if (!resolved) { this.stopDragAutoScroll(); this.clearInstanceLineIndicator(); return; }
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    this.showInstanceLineIndicator(resolved.drop, drag.doc);
    this.updateDragAutoScroll(drag.doc, resolved.view, event.clientX, event.clientY, (x, y) => {
      if (this.moduleDragState !== drag) return;
      const target = typeof drag.doc.elementFromPoint === 'function' ? drag.doc.elementFromPoint(x, y) : null;
      const next = this.resolveModuleNoteDropAt(target, x, y);
      if (next) this.showInstanceLineIndicator(next.drop, drag.doc);
      else this.clearInstanceLineIndicator();
    });
  };

  private readonly handleModuleDragDrop = (event: DragEvent) => {
    const drag = this.moduleDragState;
    if (!drag) return;
    const resolved = this.resolveModuleNoteDropAt(event.target as Element | null, event.clientX, event.clientY);
    if (!resolved) { this.endModuleDrag(); return; }
    event.preventDefault();
    event.stopPropagation();
    this.moduleDropHandled = true;
    window.setTimeout(() => { this.moduleDropHandled = false; }, 0);
    const { view, drop } = resolved;
    this.endModuleDrag();
    if (!view.file || !view.editor) return;
    const current = view.editor.getValue();
    const result = insertModuleBlockAtLine(current, drag.id, drop.line);
    if (result?.changed) this.applyEditorTextKeepingView(view, current, result.text);
  };

  private applyEditorTextKeepingView(view: MarkdownView, oldText: string, newText: string) {
    const editor = view.editor;
    const change = computeTextChange(oldText, newText);
    if (!change) return;
    const oldLength = oldText.length;
    const newLength = newText.length;
    let selections: Array<{ anchor: { line: number; ch: number }; head: { line: number; ch: number } }> | null = null;
    try {
      if (typeof editor.listSelections === 'function') {
        const list = editor.listSelections();
        if (Array.isArray(list) && list.length > 0) {
          selections = list.map(selection => ({ anchor: { line: selection.anchor.line, ch: selection.anchor.ch }, head: { line: selection.head.line, ch: selection.head.ch } }));
        }
      }
    } catch { selections = null; }
    let scrollTop: number | null = null;
    try {
      if (typeof editor.getScrollInfo === 'function') {
        const info = editor.getScrollInfo();
        if (info && Number.isFinite(info.top)) scrollTop = info.top;
      }
    } catch { scrollTop = null; }
    editor.replaceRange(change.inserted, change.from, change.to);
    if (selections) {
      const oldLines = oldText.split('\n');
      const offsetOf = (position: { line: number; ch: number }) => {
        const line = Math.max(0, Math.min(position.line, oldLines.length - 1));
        let offset = 0;
        for (let index = 0; index < line; index++) offset += oldLines[index].length + 1;
        return Math.max(0, Math.min(offset + Math.max(0, position.ch), oldLength));
      };
      const mapOffset = (offset: number) => {
        if (offset <= change.prefix) return Math.min(offset, newLength);
        const removedEnd = oldLength - change.suffix;
        if (offset >= removedEnd) return Math.max(0, Math.min(offset + (newLength - oldLength), newLength));
        return Math.min(change.prefix + change.inserted.length, newLength);
      };
      const mapped = selections.map(selection => ({
        anchor: textPosition(newText, mapOffset(offsetOf(selection.anchor))),
        head: textPosition(newText, mapOffset(offsetOf(selection.head)))
      }));
      try {
        if (typeof editor.setSelections === 'function') editor.setSelections(mapped);
        else if (typeof editor.setSelection === 'function' && mapped[0]) editor.setSelection(mapped[0].anchor, mapped[0].head);
      } catch { /* Selection restore is best-effort. */ }
    }
    if (scrollTop !== null) {
      const restore = () => {
        try { if (typeof editor.scrollTo === 'function') editor.scrollTo(null, scrollTop); } catch { /* Ignore scroll restore failures. */ }
      };
      restore();
      const win = view.containerEl?.ownerDocument?.defaultView ?? window;
      if (win && typeof win.requestAnimationFrame === 'function') {
        win.requestAnimationFrame(() => { restore(); win.requestAnimationFrame(restore); });
        win.setTimeout(restore, 120);
      }
    }
  }

  private clearInstanceDrag() {
    this.instanceDrag = null;
    this.stopDragAutoScroll();
    this.setInstanceDropTarget(null);
    this.clearInstanceLineIndicator();
  }

  get locale(): Locale { return resolveLocale(this.data.language); }
  get languagePreference(): LanguagePreference { return this.data.language; }
  get allowScripts(): boolean { return this.data.allowScripts; }
  async setAllowScripts(value: boolean) {
    if (this.data.allowScripts === value) return;
    this.data.allowScripts = value;
    await this.persist();
    document.dispatchEvent(new CustomEvent(SCRIPT_SETTING_EVENT));
    this.renderManager();
  }
  t = (key: MessageKey, params?: MessageParams): string => translate(this.locale, key, params);

  override async onload() {
    const loaded = await this.loadData() as Partial<StoredData> | null;
    const secrets: Record<string, string> = {};
    if (loaded?.secrets && typeof loaded.secrets === 'object') {
      for (const [key, value] of Object.entries(loaded.secrets)) if (typeof value === 'string') secrets[key] = value;
    }
    const consents: Record<string, SourceConsent> = {};
    if (loaded?.consents && typeof loaded.consents === 'object') {
      for (const [key, value] of Object.entries(loaded.consents)) {
        if (value && typeof value === 'object' && typeof value.endpoint === 'string' && typeof value.method === 'string') {
          consents[key] = { endpoint: value.endpoint, method: value.method, approvedAt: typeof value.approvedAt === 'string' ? value.approvedAt : '' };
        }
      }
    }
    const moduleOrder: string[] = [];
    if (Array.isArray(loaded?.moduleOrder)) {
      for (const id of loaded.moduleOrder) if (typeof id === 'string' && !moduleOrder.includes(id)) moduleOrder.push(id);
    }
    const scriptStorage: Record<string, Record<string, unknown>> = {};
    if (loaded?.scriptStorage && typeof loaded.scriptStorage === 'object' && !Array.isArray(loaded.scriptStorage)) {
      for (const [scope, entries] of Object.entries(loaded.scriptStorage)) {
        if (!scope.includes('::') || !entries || typeof entries !== 'object' || Array.isArray(entries)) continue;
        const clean: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(entries)) {
          if (!isScriptStorageKey(key)) continue;
          try {
            const json = JSON.stringify(value);
            if (json !== undefined) clean[key] = JSON.parse(json);
          } catch {
            /* Skip storage values that are no longer serializable. */
          }
        }
        if (Object.keys(clean).length) scriptStorage[scope] = clean;
      }
    }
    this.data = { secrets, consents, moduleOrder, scriptStorage, language: parseLanguagePreference(loaded?.language), allowScripts: loaded?.allowScripts === true, quickStartSeen: loaded?.quickStartSeen === true, sampleModuleSeeded: loaded?.sampleModuleSeeded === true, exampleNoteSeeded: loaded?.exampleNoteSeeded === true };
    await this.refreshModuleFiles();
    await this.ensureAgentSkill();
    await this.ensureSampleModule();
    await this.ensureExampleNote();
    this.registerEvent(this.app.vault.on('create', file => { if (isModuleFilePath(file.path)) void this.refreshModuleFiles(); }));
    this.registerEvent(this.app.vault.on('modify', file => { if (isModuleFilePath(file.path)) void this.refreshModuleFiles(); }));
    this.registerEvent(this.app.vault.on('delete', file => { if (isModuleFilePath(file.path)) void this.refreshModuleFiles(); }));
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
      if (isModuleFilePath(file.path) || isModuleFilePath(oldPath)) void this.refreshModuleFiles();
    }));
    this.registerInterval(window.setInterval(() => { void this.pollModuleFiles(); }, MODULE_POLL_INTERVAL_MS));
    this.registerEvent(this.app.workspace.on('editor-drop', (event, editor) => {
      if (event.defaultPrevented) return;
      if (this.moduleDropHandled) { this.moduleDropHandled = false; return; }
      const payload = event.dataTransfer?.getData(DRAG_MIME);
      if (!payload) return;
      const moduleId = parseModuleRefId(payload);
      if (!moduleId) return;
      const module = this.moduleById(moduleId);
      if (!module?.active) { event.preventDefault(); new Notice(this.t('activateBeforeDrag')); return; }
      event.preventDefault();
      editor.replaceSelection(moduleBlock(module.id));
    }));
    this.registerView(VIEW_TYPE, leaf => new ModuleManagerView(leaf, this));
    this.addSettingTab(new NoteModulesSettingTab(this.app, this));
    this.addRibbonIcon('dice', this.t('pluginName'), () => { void this.openManager(); });
    this.app.workspace.onLayoutReady(() => {
      void this.openManager();
      if (!this.data.quickStartSeen) void this.startQuickStart();
    });
    const handleModuleBlock = (source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) => {
      const moduleId = parseModuleRefId(source);
      if (!moduleId) { el.createEl('p', { text: this.t('invalidModuleReference') }); return; }
      const module = this.moduleById(moduleId);
      if (!module) { el.createEl('p', { text: this.t('moduleNotFound') }); return; }
      const file = this.app.vault.getAbstractFileByPath(ctx.sourcePath);
      if (!(file instanceof TFile)) { el.createEl('p', { text: this.t('openInMarkdown') }); return; }
      const child = new ModuleRenderer(el, this, file, module, () => ctx.getSectionInfo(el));
      ctx.addChild(child);
      child.render();
    };
    this.registerMarkdownCodeBlockProcessor(MODULE_BLOCK_LANGUAGE, handleModuleBlock);
  }

  override onunload() {
    this.endTour();
  }

  async openManager() {
    let leaf: WorkspaceLeaf | undefined = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = this.app.workspace.getRightLeaf(false) ?? undefined;
      if (!leaf) return;
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    await this.app.workspace.revealLeaf(leaf);
  }

  endTour() {
    this.tour?.finish();
    this.tour = null;
  }

  async startQuickStart(): Promise<void> {
    if (!this.data.quickStartSeen) {
      this.data.quickStartSeen = true;
      void this.persist().catch(() => undefined);
    }
    this.endTour();
    try { await this.openManager(); } catch { /* Sidebar may be unavailable. */ }
    try { await this.openExampleNote(); } catch { /* Example note may not exist. */ }
    const doc = this.app.workspace.containerEl?.ownerDocument ?? document;
    this.tour = new QuickStartTour(this, doc);
    this.tour.start();
  }

  openQuickStart() {
    void this.startQuickStart().catch(error => new Notice(errorText(error)));
  }

  async openExampleNote(): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(EXAMPLE_NOTE_PATH);
    if (!(file instanceof TFile)) return;
    const workspace = this.app.workspace;
    if (typeof workspace.getLeavesOfType === 'function') {
      const existing = workspace.getLeavesOfType('markdown').find(leaf => {
        const view = leaf.view as { file?: TFile | null } | undefined;
        return view?.file?.path === file.path;
      });
      if (existing) {
        await workspace.revealLeaf(existing);
        return;
      }
    }
    if (typeof workspace.getLeaf !== 'function') return;
    const leaf = workspace.getLeaf('tab');
    if (leaf && typeof leaf.openFile === 'function') await leaf.openFile(file);
  }

  async ensureExampleNote(): Promise<boolean> {
    if (this.data.exampleNoteSeeded) return false;
    let created = false;
    try {
      if (!this.app.vault.getAbstractFileByPath(EXAMPLE_NOTE_PATH)) {
        await this.app.vault.create(EXAMPLE_NOTE_PATH, this.exampleNoteContent());
        created = true;
      }
    } catch {
      return false;
    }
    this.data.exampleNoteSeeded = true;
    await this.persist();
    return created;
  }

  private exampleNoteContent(): string {
    if (this.locale === 'zh') {
      return [
        '---',
        'weather_place: 北京',
        'weather_latitude: 39.9042',
        'weather_longitude: 116.4074',
        '---',
        '',
        '# Agent Widgets 示例笔记',
        '',
        '这篇笔记用来试玩内置的 **Example: Location weather** 模块。顶部属性是普通的 YAML 属性，模块会读取并写回它们。',
        '',
        '1. 点击左侧功能区的骰子图标，打开 Agent Widgets 侧栏。',
        '2. 把 **Example: Location weather** 卡片拖到下面的正文里，实例会自动请求天气；首次请在弹窗中点击一次 **允许此来源**。',
        '3. 修改模块里的地点、纬度或经度：数值会保存到这篇笔记的属性中，坐标变化后天气会自动刷新。',
        '',
        '不需要时可以直接删除这篇笔记，或只删除笔记里的模块实例。',
        ''
      ].join('\n');
    }
    return [
      '---',
      'weather_place: Beijing',
      'weather_latitude: 39.9042',
      'weather_longitude: 116.4074',
      '---',
      '',
      '# Agent Widgets example',
      '',
      'This note is a playground for the built-in **Example: Location weather** module. The properties above are ordinary YAML properties; the module reads and writes them.',
      '',
      '1. Click the dice icon in the ribbon to open the Agent Widgets sidebar.',
      '2. Drag the **Example: Location weather** card into the body of this note. The instance requests the weather automatically; the first time, click **Allow this source** in the dialog.',
      '3. Edit the place, latitude, or longitude inside the module: values are saved to this note’s properties, and changing the coordinates refreshes the weather.',
      '',
      'When you are done, delete this note or just remove the module instance from it.',
      ''
    ].join('\n');
  }

  private async ensureAdapterFolder(folder: string) {
    const adapter = this.app.vault.adapter;
    let current = '';
    for (const part of folder.split('/').filter(Boolean)) {
      current = current ? `${current}/${part}` : part;
      if (!(await adapter.exists(current))) await adapter.mkdir(current);
    }
  }

  async ensureAgentSkill(): Promise<{ written: string[]; failed: string[] }> {
    const adapter = this.app.vault.adapter;
    const written: string[] = [];
    const failed: string[] = [];
    for (const path of AGENT_SKILL_PATHS) {
      try {
        if (await adapter.exists(path)) {
          const current = await adapter.read(path);
          if (current.replace(/\r\n/g, '\n') === agentSkillText.replace(/\r\n/g, '\n')) continue;
        }
        const folder = path.slice(0, path.lastIndexOf('/'));
        await this.ensureAdapterFolder(folder);
        await adapter.write(path, agentSkillText);
        written.push(path);
      } catch {
        failed.push(path);
      }
    }
    return { written, failed };
  }

  async ensureSampleModule(): Promise<boolean> {
    if (this.data.sampleModuleSeeded) return false;
    const adapter = this.app.vault.adapter;
    const target = moduleFilePath(SAMPLE_MODULE.id);
    let written = false;
    try {
      await this.ensureAdapterFolder(MODULE_FOLDER);
      if (!(await adapter.exists(target))) {
        await adapter.write(target, serializeModule(SAMPLE_MODULE));
        written = true;
      }
    } catch {
      return false;
    }
    this.data.sampleModuleSeeded = true;
    await this.persist();
    await this.refreshModuleFiles();
    return written;
  }

  async persist() { await this.saveData(this.data); }
  async setLanguage(language: LanguagePreference) {
    if (this.data.language === language) return;
    this.data.language = language;
    await this.persist();
    await this.refreshModuleFiles();
    document.dispatchEvent(new CustomEvent(LANGUAGE_EVENT));
    this.renderManager();
  }
  modules() {
    const rank = new Map(this.data.moduleOrder.map((id, index) => [id, index]));
    return [...this.fileModules].sort((a, b) => {
      const aRank = rank.get(a.id);
      const bRank = rank.get(b.id);
      if (aRank !== undefined && bRank !== undefined) return aRank - bRank;
      if (aRank !== undefined) return -1;
      if (bRank !== undefined) return 1;
      return 0;
    });
  }
  moduleById(id: string) { return this.fileModules.find(module => module.id === id); }
  moduleFileErrors() { return this.fileErrors; }
  async reorderModule(draggedId: string, targetId: string, placeBefore: boolean) {
    if (draggedId === targetId) return false;
    const ids = this.modules().map(module => module.id).filter(id => id !== draggedId);
    const targetIndex = ids.indexOf(targetId);
    if (targetIndex < 0 || !this.moduleById(draggedId)) return false;
    ids.splice(placeBefore ? targetIndex : targetIndex + 1, 0, draggedId);
    this.data.moduleOrder = ids;
    await this.persist();
    this.renderManager();
    return true;
  }

  getSecret(ref: string): string | null { return this.data.secrets[ref] ?? null; }
  async setSecret(ref: string, value: string) {
    if (value) this.data.secrets[ref] = value;
    else delete this.data.secrets[ref];
    await this.persist();
  }
  getScriptStorage(moduleId: string, filePath: string, key: string): unknown {
    const scope = this.data.scriptStorage[`${moduleId}::${filePath}`];
    if (!scope || !Object.prototype.hasOwnProperty.call(scope, key)) return null;
    return scope[key];
  }
  async setScriptStorage(moduleId: string, filePath: string, key: string, value: unknown) {
    const scopeKey = `${moduleId}::${filePath}`;
    const scope = this.data.scriptStorage[scopeKey] ?? {};
    if (!Object.prototype.hasOwnProperty.call(scope, key) && Object.keys(scope).length >= MAX_SCRIPT_STORAGE_KEYS) {
      throw new Error(`Storage limit reached: at most ${MAX_SCRIPT_STORAGE_KEYS} keys per module and note.`);
    }
    scope[key] = value;
    this.data.scriptStorage[scopeKey] = scope;
    await this.persist();
  }

  private consentKey(moduleId: string, sourceName: string) { return `${moduleId}::${sourceName}`; }
  isSourceApproved(moduleId: string, source: ExternalDataSource): boolean {
    const consent = this.data.consents[this.consentKey(moduleId, source.name)];
    return Boolean(consent && consent.endpoint === source.endpoint && consent.method === source.method);
  }
  async approveSource(moduleId: string, source: ExternalDataSource) {
    this.data.consents[this.consentKey(moduleId, source.name)] = { endpoint: source.endpoint, method: source.method, approvedAt: new Date().toISOString() };
    await this.persist();
  }
  async revokeSource(moduleId: string, sourceName: string) {
    delete this.data.consents[this.consentKey(moduleId, sourceName)];
    await this.persist();
  }
  listConsents() {
    return Object.entries(this.data.consents).map(([key, value]) => {
      const separator = key.indexOf('::');
      return { moduleId: separator < 0 ? key : key.slice(0, separator), sourceName: separator < 0 ? '' : key.slice(separator + 2), ...value };
    });
  }
  requestSourceApproval(module: ModuleDefinition, source: ExternalDataSource, preview: SourcePreview): Promise<boolean> {
    const key = this.consentKey(module.id, source.name);
    const pending = this.approvalPrompts.get(key);
    if (pending) return pending;
    const prompt = new Promise<boolean>(resolve => {
      new FetchConsentModal(this.app, this.t, module, source, preview, approved => {
        void (async () => {
          if (approved) await this.approveSource(module.id, source);
          resolve(approved);
        })().catch(() => resolve(approved));
      }).open();
    }).finally(() => { this.approvalPrompts.delete(key); });
    this.approvalPrompts.set(key, prompt);
    return prompt;
  }

  private async moduleFolderSignature(): Promise<string> {
    const adapter = this.app.vault.adapter;
    if (!(await adapter.exists(MODULE_FOLDER))) return '';
    const listed = await adapter.list(MODULE_FOLDER);
    const parts: string[] = [];
    for (const path of listed.files.filter(isModuleFilePath).sort()) {
      const stat = await adapter.stat(path);
      parts.push(`${path}:${stat?.mtime ?? 0}:${stat?.size ?? 0}`);
    }
    return parts.join('|');
  }

  async pollModuleFiles() {
    if (this.moduleRefreshing) return;
    let signature: string;
    try { signature = await this.moduleFolderSignature(); } catch { return; }
    if (signature === this.moduleSignature) return;
    await this.refreshModuleFiles();
  }

  private async refreshModuleFiles() {
    this.moduleRefreshing = true;
    try {
      await this.loadModuleFiles();
    } finally {
      this.moduleRefreshing = false;
    }
  }

  private async loadModuleFiles() {
    const adapter = this.app.vault.adapter;
    const modules: ModuleDefinition[] = [];
    const paths = new Map<string, string>();
    const errors: string[] = [];
    try {
      if (await adapter.exists(MODULE_FOLDER)) {
        const listed = await adapter.list(MODULE_FOLDER);
        for (const path of listed.files.filter(isModuleFilePath).sort()) {
          let parsed: ModuleDefinition | null = null;
          try { parsed = parseModuleFile(await adapter.read(path)); } catch { parsed = null; }
          if (!parsed) { errors.push(this.t('moduleErrorInvalidJson', { path })); continue; }
          if (paths.has(parsed.id)) { errors.push(this.t('moduleErrorDuplicateId', { path, id: parsed.id })); continue; }
          paths.set(parsed.id, path);
          modules.push({ ...parsed, description: parsed.description ?? this.t('defaultModuleDescription') });
        }
      }
    } catch (error) {
      errors.push(this.t('moduleErrorReadFolder', { folder: MODULE_FOLDER, error: error instanceof Error ? error.message : this.t('couldNotReadFolder') }));
    }
    const previous = new Map(this.fileModules.map(module => [module.id, module]));
    const changed: ModuleDefinition[] = [];
    for (const module of modules) {
      const old = previous.get(module.id);
      if (!old || JSON.stringify(old) !== JSON.stringify(module)) changed.push(module);
    }
    for (const old of this.fileModules) {
      if (!paths.has(old.id)) changed.push({ ...old, active: false });
    }
    this.fileModules = modules;
    this.fileModulePaths = paths;
    this.fileErrors = errors;
    try { this.moduleSignature = await this.moduleFolderSignature(); } catch { /* Keep the previous signature so the next poll retries. */ }
    for (const module of changed) this.emitState(module);
    this.renderManager();
  }

  private renderManager() {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (leaf.view instanceof ModuleManagerView) leaf.view.render();
    }
  }

  private async writeFileModule(module: ModuleDefinition) {
    const target = this.fileModulePaths.get(module.id) ?? moduleFilePath(module.id);
    const adapter = this.app.vault.adapter;
    await this.ensureAdapterFolder(MODULE_FOLDER);
    await adapter.write(target, serializeModule(module));
    this.fileModulePaths.set(module.id, target);
    try { this.moduleSignature = await this.moduleFolderSignature(); } catch { /* Keep the previous signature so the next poll retries. */ }
  }

  async setModuleActive(module: ModuleDefinition, active: boolean) {
    module.active = active;
    await this.writeFileModule(module);
    this.emitState(module);
  }

  async updateModule(updated: ModuleDefinition) {
    if (!this.fileModulePaths.has(updated.id)) return;
    const fileIndex = this.fileModules.findIndex(item => item.id === updated.id);
    if (fileIndex < 0) return;
    this.fileModules[fileIndex] = updated;
    await this.writeFileModule(updated);
    this.emitState(updated);
  }

  async updateExternalData(moduleId: string, externalData: ExternalDataDeclaration): Promise<{ ok: boolean; error?: string; revokedApprovals?: number }> {
    const index = this.fileModules.findIndex(item => item.id === moduleId);
    if (index < 0) return { ok: false, error: this.t('moduleNotFound') };
    const current = this.fileModules[index];
    const candidate: ModuleDefinition = { ...current, externalData };
    if (!validateModule(candidate)) return { ok: false, error: this.t('errCheckNetworkSettings') };
    const previousSources = new Map((current.externalData?.sources ?? []).map(source => [source.name, source]));
    let revokedApprovals = 0;
    for (const oldSource of previousSources.values()) {
      const nextSource = externalData.sources.find(source => source.name === oldSource.name);
      if (nextSource && nextSource.endpoint === oldSource.endpoint && nextSource.method === oldSource.method) continue;
      const key = this.consentKey(moduleId, oldSource.name);
      if (key in this.data.consents) {
        delete this.data.consents[key];
        revokedApprovals++;
      }
    }
    this.fileModules[index] = candidate;
    await this.writeFileModule(candidate);
    if (revokedApprovals > 0) await this.persist();
    this.emitState(candidate);
    this.renderManager();
    return { ok: true, revokedApprovals };
  }

  async duplicateModule(module: ModuleDefinition) {
    if (!this.fileModulePaths.has(module.id)) return;
    const copy = duplicateModule(module, `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
    this.fileModules.push(copy);
    await this.writeFileModule(copy);
  }

  async countModuleInstances(moduleId: string): Promise<{ notes: number; instances: number }> {
    let notes = 0;
    let instances = 0;
    for (const file of this.app.vault.getMarkdownFiles()) {
      try {
        const count = countModuleBlocks(await this.app.vault.cachedRead(file), moduleId);
        if (count > 0) { notes++; instances += count; }
      } catch { /* Ignore unreadable notes while counting instances. */ }
    }
    return { notes, instances };
  }

  async removeModuleInstances(moduleId: string): Promise<{ notes: number; instances: number; failed: string[] }> {
    let notes = 0;
    let instances = 0;
    const failed: string[] = [];
    for (const file of this.app.vault.getMarkdownFiles()) {
      try {
        const current = await this.app.vault.cachedRead(file);
        if (countModuleBlocks(current, moduleId) === 0) continue;
        let removed = 0;
        await this.app.vault.process(file, data => {
          const result = removeModuleBlocks(data, moduleId);
          removed = result.removed;
          return result.text;
        });
        if (removed > 0) { notes++; instances += removed; }
      } catch {
        failed.push(file.path);
      }
    }
    return { notes, instances, failed };
  }

  async deleteModule(module: ModuleDefinition) {
    const path = this.fileModulePaths.get(module.id);
    if (path) {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (file instanceof TFile) await this.app.fileManager.trashFile(file);
      else await this.app.vault.adapter.remove(path);
      this.fileModulePaths.delete(module.id);
    }
    this.fileModules = this.fileModules.filter(item => item.id !== module.id);
    let changed = false;
    for (const key of Object.keys(this.data.consents)) {
      if (key.startsWith(`${module.id}::`)) { delete this.data.consents[key]; changed = true; }
    }
    for (const key of Object.keys(this.data.scriptStorage)) {
      if (key.startsWith(`${module.id}::`)) { delete this.data.scriptStorage[key]; changed = true; }
    }
    if (changed) await this.persist();
    this.emitState({ ...module, active: false });
  }
  emitState(module: ModuleDefinition) { document.dispatchEvent(new CustomEvent(MODULE_EVENT, { detail: { id: module.id, active: module.active } })); }
  eventName() { return MODULE_EVENT; }
  findMarkdownView(filePath: string): MarkdownView | null {
    return this.app.workspace.getLeavesOfType('markdown')
      .map(leaf => leaf.view)
      .find((candidate): candidate is MarkdownView => candidate instanceof MarkdownView && candidate.file?.path === filePath) ?? null;
  }

  removeModuleBlock(file: TFile, section: { lineStart: number; lineEnd: number } | null) {
    if (!section) { new Notice(this.t('moduleBlockNotFound')); return; }
    const view = this.findMarkdownView(file.path);
    if (!view) { new Notice(this.t('openEditableViewToRemove')); return; }
    const current = view.editor.getValue();
    const eol = current.includes('\r\n') ? '\r\n' : '\n';
    const lines = current.split(/\r?\n/);
    const start = Math.max(0, Math.min(section.lineStart, lines.length));
    const end = Math.max(start, Math.min(section.lineEnd + 1, lines.length));
    if (end <= start) return;
    const next = [...lines.slice(0, start), ...lines.slice(end)].join(eol);
    this.applyEditorTextKeepingView(view, current, next);
  }

  async removeInstance(file: TFile, section: { lineStart: number; lineEnd: number } | null, module: ModuleDefinition, removeBoundData: boolean) {
    if (removeBoundData) await this.app.fileManager.processFrontMatter(file, (frontmatter: Record<string, unknown>) => { for (const path of modulePropertyPaths(module)) delete frontmatter[path]; });
    this.removeModuleBlock(file, section);
  }

  private async applyInstanceMove(
    file: TFile,
    compute: (source: string) => ModuleBlockMoveResult | null
  ): Promise<boolean> {
    const view = this.findMarkdownView(file.path);
    if (view) {
      const current = view.editor.getValue();
      const result = compute(current);
      if (!result) { new Notice(this.t('instanceMoveFailed')); return false; }
      if (result.changed) this.applyEditorTextKeepingView(view, current, result.text);
      return result.changed;
    }
    const holder: { status: 'failed' | 'changed' | 'unchanged' } = { status: 'failed' };
    await this.app.vault.process(file, data => {
      const result = compute(data);
      if (!result) { holder.status = 'failed'; return data; }
      holder.status = result.changed ? 'changed' : 'unchanged';
      return result.text;
    });
    if (holder.status === 'failed') { new Notice(this.t('instanceMoveFailed')); return false; }
    return holder.status === 'changed';
  }

  async reorderInstance(file: TFile, dragged: ModuleBlockRange | null, target: ModuleBlockRange | null, placeBefore: boolean): Promise<boolean> {
    return this.applyInstanceMove(file, source => moveModuleBlock(source, dragged, target, placeBefore));
  }

  async moveInstanceToLine(file: TFile, dragged: ModuleBlockRange | null, insertLine: number): Promise<boolean> {
    return this.applyInstanceMove(file, source => moveModuleBlockToLine(source, dragged, insertLine));
  }
}
