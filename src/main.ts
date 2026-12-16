import { App, ItemView, MarkdownPostProcessorContext, MarkdownRenderChild, MarkdownView, Modal, Notice, Plugin, PluginSettingTab, requestUrl, sanitizeHTMLToDom, Setting, TFile, WorkspaceLeaf } from 'obsidian';
import type { Editor } from 'obsidian';
import { buildSourceRequest, countModuleBlocks, duplicateModule, ExternalDataAuth, ExternalDataDeclaration, ExternalDataSource, extractResponseField, ModuleBlockMoveResult, ModuleBlockRange, ModuleDefinition, moveModuleBlock, moveModuleBlockToLine, interpolateParams, isValidPropertyName, isModuleFilePath, MODULE_BLOCK_LANGUAGE, MODULE_FOLDER, moduleFilePath, parseModuleFile, removeModuleBlocks, sanitizeViewHtml, scopeCss, serializeModule, validateModule, ViewSpec } from './schema';
import agentSkillText from '../skills/note-modules/SKILL.md';
import { SAMPLE_MODULE, SAMPLE_MODULE_ID } from './sample-module';

import { MessageKey, MessageParams, LanguagePreference, Locale, resolveLocale, translate, Translator } from './i18n';

interface SourceConsent { endpoint: string; method: string; approvedAt: string }
interface StoredData { secrets: Record<string, string>; consents: Record<string, SourceConsent>; moduleOrder: string[]; language: LanguagePreference; quickStartSeen: boolean; sampleModuleSeeded: boolean; exampleNoteSeeded: boolean }
interface InstanceDragState {
  filePath: string;
  element: HTMLElement;
  getSection: () => ModuleBlockRange | null;
}

interface EditorLineDrop {
  line: number;
  top: number;
  left: number;
  width: number;
}

interface CodeMirrorLine {
  from: number;
  to: number;
  number: number;
}

interface CodeMirrorView {
  state?: { doc?: { length: number; lines: number; lineAt(offset: number): CodeMirrorLine } };
  contentDOM?: HTMLElement;
  posAtCoords?: (coords: { x: number; y: number }) => number | null;
  coordsAtPos?: (offset: number) => { left: number; right: number; top: number; bottom: number } | null;
}

const VIEW_TYPE = 'note-modules-manager';
const MODULE_EVENT = 'note-modules-module-state';
const LANGUAGE_EVENT = 'note-modules-language-changed';
const DRAG_MIME = 'application/x-note-module';
const INSTANCE_DRAG_MIME = 'application/x-note-module-instance';
const MAX_NETWORK_RESPONSE_BYTES = 100 * 1024;
const FETCH_TIMEOUT_MS = 15000;
const PROPERTY_REFRESH_DEBOUNCE_MS = 250;
const MODULE_POLL_INTERVAL_MS = 1500;
const AGENT_SKILL_PATHS = [
  '.agents/skills/note-modules/SKILL.md',
  '.claude/skills/note-modules/SKILL.md'
] as const;
const EXAMPLE_NOTE_PATH = 'Note Modules Example.md';
const AGENT_SKILL_EXAMPLE_PROMPT = 'Create a reading focus module for this note. Track pages_read from 0 to 30 with a progress display, an "Add 1 page" button, a reset button, a 25-minute timer, and a checklist stored in reading_preflight as a list.';

function moduleBlock(moduleId: string) { return `\n\n\`\`\`${MODULE_BLOCK_LANGUAGE}\n${JSON.stringify({ id: moduleId })}\n\`\`\`\n`; }

function parseLanguagePreference(value: unknown): LanguagePreference { return value === 'en' || value === 'zh' ? value : 'auto'; }
function parseModuleRefId(raw: string): string | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !('id' in parsed)) return null;
    const id = parsed.id;
    return typeof id === 'string' ? id : null;
  } catch { return null; }
}
function errorText(error: unknown): string { return error instanceof Error ? error.message : String(error); }

function textPosition(text: string, offset: number) {
  const before = text.slice(0, offset);
  const lastBreak = before.lastIndexOf('\n');
  return { line: before.split('\n').length - 1, ch: lastBreak < 0 ? offset : offset - lastBreak - 1 };
}

function applyEditorText(editor: Editor, oldText: string, newText: string) {
  if (oldText === newText) return;
  const maxPrefix = Math.min(oldText.length, newText.length);
  let prefix = 0;
  while (prefix < maxPrefix && oldText[prefix] === newText[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < oldText.length - prefix &&
    suffix < newText.length - prefix &&
    oldText[oldText.length - 1 - suffix] === newText[newText.length - 1 - suffix]
  ) suffix++;
  const from = textPosition(oldText, prefix);
  const to = textPosition(oldText, oldText.length - suffix);
  editor.replaceRange(newText.slice(prefix, newText.length - suffix), from, to);
}

function getEditorCodeMirror(view: MarkdownView): CodeMirrorView | null {
  const editor = view.editor as (Editor & { cm?: CodeMirrorView }) | undefined;
  if (editor?.cm) return editor.cm;
  const mode = view.currentMode as ({ cm?: CodeMirrorView } | undefined);
  return mode?.cm ?? null;
}

function resolveEditorLineDrop(view: MarkdownView, clientX: number, clientY: number): EditorLineDrop | null {
  if (typeof view.getMode === 'function' && view.getMode() === 'preview') return null;
  const cm = getEditorCodeMirror(view);
  const doc = cm?.state?.doc;
  if (!cm || !doc || typeof cm.posAtCoords !== 'function') return null;
  const contentRect = cm.contentDOM?.getBoundingClientRect?.();
  const editorRect = contentRect && contentRect.height > 0 ? contentRect : view.containerEl?.getBoundingClientRect?.();
  if (!editorRect || editorRect.height <= 0) return null;

  const offset = cm.posAtCoords({ x: clientX, y: clientY });
  let lineNumber: number;
  let top: number;
  if (offset === null || offset === undefined) {
    if (clientY > editorRect.bottom) {
      lineNumber = doc.lines;
      top = editorRect.bottom;
    } else {
      return null;
    }
  } else {
    const line = doc.lineAt(offset);
    lineNumber = line.number - 1;
    const coords = cm.coordsAtPos?.(line.from);
    if (coords) {
      const after = clientY > (coords.top + coords.bottom) / 2;
      lineNumber = after ? lineNumber + 1 : lineNumber;
      top = after ? coords.bottom : coords.top;
    } else {
      top = clientY;
    }
  }
  lineNumber = Math.max(0, Math.min(lineNumber, doc.lines));
  return { line: lineNumber, top, left: editorRect.left, width: editorRect.width };
}

function cloneValue(value: unknown): unknown {
  return Array.isArray(value) ? (value as unknown[]).slice() : value;
}

function formatDisplayValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map(item => formatDisplayValue(item)).join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function parseAttributeNumber(el: Element, name: string): number | undefined {
  const raw = el.getAttribute(name);
  if (raw === null || raw.trim() === '') return undefined;
  const numeric = Number(raw);
  return Number.isFinite(numeric) ? numeric : undefined;
}

function coerceAttributeValue(raw: string | null): unknown {
  if (raw === null) return '';
  const trimmed = raw.trim();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed !== '' && /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(trimmed)) {
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric)) return numeric;
  }
  return raw;
}

function parseTimerSeconds(raw: string | null): number | null {
  if (raw === null) return null;
  const value = Number(raw.trim());
  return Number.isInteger(value) && value >= 1 && value <= 86400 ? value : null;
}

function formatTimer(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  return `${Math.floor(safe / 60).toString().padStart(2, '0')}:${(safe % 60).toString().padStart(2, '0')}`;
}

function modulePropertyPaths(module: ModuleDefinition): string[] {
  const paths = new Set<string>();
  const html = module.view.html;
  const attrPattern = /\b(?:data-bind|data-target|data-if|data-if-not)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  let match: RegExpExecArray | null;
  while ((match = attrPattern.exec(html)) !== null) {
    const raw = (match[1] ?? match[2] ?? '').trim();
    if (!raw || raw.startsWith('net:')) continue;
    if (isValidPropertyName(raw)) paths.add(raw);
  }
  return [...paths];
}

interface SourcePreview {
  method: string;
  url: string;
  body?: string;
  sends: string[];
  receives: string[];
  purpose: string;
}

export default class NoteModulesPlugin extends Plugin {
  private data: StoredData = { secrets: {}, consents: {}, moduleOrder: [], language: 'auto', quickStartSeen: false, sampleModuleSeeded: false, exampleNoteSeeded: false };
  private tour: QuickStartTour | null = null;
  private fileModules: ModuleDefinition[] = [];
  private fileModulePaths = new Map<string, string>();
  private fileErrors: string[] = [];
  private moduleSignature = '';
  private moduleRefreshing = false;
  private approvalPrompts = new Map<string, Promise<boolean>>();
  instanceDrag: InstanceDragState | null = null;
  instanceDropTarget: HTMLElement | null = null;
  private instanceLineIndicator: HTMLElement | null = null;

  beginInstanceDrag(state: InstanceDragState) {
    this.clearInstanceDrag();
    this.instanceDrag = state;
  }

  showInstanceLineIndicator(drop: EditorLineDrop) {
    const doc = this.instanceDrag?.element.ownerDocument;
    if (!doc?.body) return;
    if (!this.instanceLineIndicator || this.instanceLineIndicator.ownerDocument !== doc) {
      this.instanceLineIndicator?.remove();
      this.instanceLineIndicator = doc.body.createDiv({ cls: 'note-modules-instance-drop-line' });
    }
    this.instanceLineIndicator.style.left = `${Math.max(0, drop.left)}px`;
    this.instanceLineIndicator.style.top = `${Math.max(0, drop.top - 1)}px`;
    this.instanceLineIndicator.style.width = `${Math.max(24, drop.width)}px`;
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
    this.setInstanceDropTarget(null);
    this.clearInstanceLineIndicator();
  }

  private clearInstanceDrag() {
    this.instanceDrag = null;
    this.setInstanceDropTarget(null);
    this.clearInstanceLineIndicator();
  }

  get locale(): Locale { return resolveLocale(this.data.language); }
  get languagePreference(): LanguagePreference { return this.data.language; }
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
    this.data = { secrets, consents, moduleOrder, language: parseLanguagePreference(loaded?.language), quickStartSeen: loaded?.quickStartSeen === true, sampleModuleSeeded: loaded?.sampleModuleSeeded === true, exampleNoteSeeded: loaded?.exampleNoteSeeded === true };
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
        '# Note Modules 示例笔记',
        '',
        '这篇笔记用来试玩内置的 **Example: Location weather** 模块。顶部属性是普通的 YAML 属性，模块会读取并写回它们。',
        '',
        '1. 点击左侧功能区的骰子图标，打开 Note Modules 侧栏。',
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
      '# Note Modules example',
      '',
      'This note is a playground for the built-in **Example: Location weather** module. The properties above are ordinary YAML properties; the module reads and writes them.',
      '',
      '1. Click the dice icon in the ribbon to open the Note Modules sidebar.',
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
    view.editor.replaceRange('', { line: section.lineStart, ch: 0 }, { line: Math.min(section.lineEnd + 1, view.editor.lineCount()), ch: 0 });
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
      if (result.changed) applyEditorText(view.editor, current, result.text);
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

class ModuleRenderer extends MarkdownRenderChild {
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
  constructor(container: HTMLElement, private readonly plugin: NoteModulesPlugin, private readonly file: TFile, module: ModuleDefinition, private readonly getSection: () => { lineStart: number; lineEnd: number } | null) { super(container); this.module = module; }
  override onload() {
    document.addEventListener(this.plugin.eventName(), this.onState);
    document.addEventListener(LANGUAGE_EVENT, this.onLanguage);
    this.registerEvent(this.plugin.app.metadataCache.on('changed', file => {
      if (file.path === this.file.path) this.syncFromFrontmatter();
    }));
  }
  override onunload() {
    document.removeEventListener(this.plugin.eventName(), this.onState);
    document.removeEventListener(LANGUAGE_EVENT, this.onLanguage);
    this.detachNoteDropListeners();
    this.clearTimers();
    this.clearAutoRefresh();
    this.clearViewStyles();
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

  private resolveNoteLineDrop(event: DragEvent): EditorLineDrop | null {
    const drag = this.plugin.instanceDrag;
    if (!drag || drag.filePath !== this.file.path) return null;
    const view = this.plugin.findMarkdownView(this.file.path);
    if (!view) return null;
    const target = event.target as Element | null;
    const container = (view as unknown as { containerEl?: HTMLElement }).containerEl;
    if (container && target && typeof container.contains === 'function' && !container.contains(target)) return null;
    return resolveEditorLineDrop(view, event.clientX, event.clientY);
  }

  private handleNoteDragOver(event: DragEvent) {
    const drag = this.plugin.instanceDrag;
    if (!drag || drag.filePath !== this.file.path) return;
    const target = event.target as Element | null;
    const closest = target && typeof target.closest === 'function' ? target.closest.bind(target) : null;
    if (closest?.('.note-modules-module, .metadata-container, .frontmatter-container, .cm-gutters')) {
      this.plugin.clearInstanceLineIndicator();
      return;
    }
    const drop = this.resolveNoteLineDrop(event);
    if (!drop) { this.plugin.clearInstanceLineIndicator(); return; }
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    this.plugin.showInstanceLineIndicator(drop);
  }

  private handleNoteDrop(event: DragEvent) {
    const drag = this.plugin.instanceDrag;
    if (!drag || drag.filePath !== this.file.path) return;
    const target = event.target as Element | null;
    const closest = target && typeof target.closest === 'function' ? target.closest.bind(target) : null;
    if (closest?.('.note-modules-module, .metadata-container, .frontmatter-container, .cm-gutters')) {
      this.plugin.clearInstanceLineIndicator();
      return;
    }
    const drop = this.resolveNoteLineDrop(event);
    if (!drop) { this.plugin.clearInstanceLineIndicator(); return; }
    event.preventDefault();
    event.stopPropagation();
    const draggedSection = drag.getSection();
    this.detachNoteDropListeners();
    this.plugin.endInstanceDrag(drag.element);
    if (!draggedSection) { new Notice(this.plugin.t('instanceMoveFailed')); return; }
    void this.plugin.moveInstanceToLine(this.file, draggedSection, drop.line);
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
        el.style.display = visible ? '' : 'none';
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

class ModuleManagerView extends ItemView {
  private editingId: string | null = null;
  private draggingModuleId: string | null = null;
  constructor(leaf: WorkspaceLeaf, private readonly plugin: NoteModulesPlugin) { super(leaf); }
  override getViewType() { return VIEW_TYPE; }
  override getDisplayText() { return 'Note Modules'; }
  override getIcon() { return 'dice'; }

  override onOpen() { this.render(); return Promise.resolve(); }
  override onClose() { this.contentEl.empty(); return Promise.resolve(); }

  private clearDropIndicators() {
    for (const el of this.contentEl.querySelectorAll('.note-modules-card-drop-before, .note-modules-card-drop-after')) {
      el.classList.remove('note-modules-card-drop-before', 'note-modules-card-drop-after');
    }
  }

  private isDropAfter(card: HTMLElement, event: DragEvent) {
    if (typeof card.getBoundingClientRect !== 'function') return false;
    const rect = card.getBoundingClientRect();
    return rect.height > 0 && event.clientY > rect.top + rect.height / 2;
  }

  private bindCardDrag(card: HTMLElement, module: ModuleDefinition) {
    card.draggable = true;
    card.addEventListener('dragstart', event => {
      this.draggingModuleId = module.id;
      card.classList.add('is-dragging');
      if (!event.dataTransfer) return;
      event.dataTransfer.setData(DRAG_MIME, JSON.stringify({ id: module.id }));
      if (module.active) event.dataTransfer.setData('text/plain', moduleBlock(module.id).trim());
      event.dataTransfer.effectAllowed = module.active ? 'copyMove' : 'move';
    });
    card.addEventListener('dragend', () => {
      this.draggingModuleId = null;
      card.classList.remove('is-dragging');
      this.clearDropIndicators();
    });
    card.addEventListener('dragover', event => {
      const draggedId = this.draggingModuleId;
      if (!draggedId || draggedId === module.id) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      this.clearDropIndicators();
      card.classList.add(this.isDropAfter(card, event) ? 'note-modules-card-drop-after' : 'note-modules-card-drop-before');
    });
    card.addEventListener('dragleave', event => {
      const related = event.relatedTarget as Node | null;
      if (related && typeof card.contains === 'function' && card.contains(related)) return;
      card.classList.remove('note-modules-card-drop-before', 'note-modules-card-drop-after');
    });
    card.addEventListener('drop', event => {
      const draggedId = this.draggingModuleId;
      if (!draggedId || draggedId === module.id) return;
      event.preventDefault();
      event.stopPropagation();
      const placeBefore = !this.isDropAfter(card, event);
      this.draggingModuleId = null;
      this.clearDropIndicators();
      void (async () => {
        const moved = await this.plugin.reorderModule(draggedId, module.id, placeBefore);
        if (moved) this.render();
      })().catch(error => new Notice(errorText(error)));
    });
  }

  render() {
    const root = this.contentEl;
    const t = this.plugin.t;
    root.empty();
    root.createEl('h3', { text: t('pluginName') });
    root.createEl('p', { text: t('sidebarDescription') });
    const errors = this.plugin.moduleFileErrors();
    if (errors.length) root.createEl('p', { text: t('sidebarLoadErrors', { errors: errors.join('; ') }), cls: 'note-modules-hint' });
    root.createEl('h4', { text: t('yourModules') });
    const modules = this.plugin.modules();
    if (!modules.length) root.createEl('p', { text: t('noModules') });
    for (const module of modules) {
      const card = root.createDiv({ cls: 'note-modules-card' });
      card.setAttribute('data-module-id', module.id);
      this.bindCardDrag(card, module);
      const header = card.createDiv({ cls: 'note-modules-card-header' });
      const summary = header.createDiv({ cls: 'note-modules-card-summary' });
      const defaultDescription = t('defaultModuleDescription');
      summary.createEl('strong', { text: module.name });
      summary.createEl('small', { text: module.description ?? defaultDescription });
      if (module.externalData) summary.createEl('small', { text: t('externalDataSummary', { sources: module.externalData.sources.map(source => source.name).join(', ') }) });
      const activeSetting = new Setting(header).addToggle(toggle => toggle.setValue(module.active).onChange(async active => {
        await this.plugin.setModuleActive(module, active);
      }));
      activeSetting.infoEl.remove();
      if (this.editingId === module.id) {
        let name = module.name; let description = module.description ?? defaultDescription;
        new Setting(card).setName(t('nameLabel')).addText(text => text.setValue(name).onChange(v => name = v));
        new Setting(card).setName(t('descriptionLabel')).addTextArea(text => text.setValue(description).onChange(v => description = v));
        card.createEl('p', { text: t('editHint', { id: module.id }), cls: 'note-modules-hint' });
        new Setting(card).addButton(b => b.setButtonText(t('saveChanges')).setCta().onClick(async () => {
          const updated: ModuleDefinition = { ...module, name: name.trim(), description: description.trim() };
          if (!updated.name || !validateModule(updated)) { new Notice(t('checkNameDescription')); return; }
          await this.plugin.updateModule(updated);
          this.editingId = null;
          this.render();
        })).addButton(b => b.setButtonText(t('cancel')).onClick(() => { this.editingId = null; this.render(); }));
      }
      const actions = card.createDiv({ cls: 'note-modules-card-actions' });
      actions.createEl('button', { text: t('edit') }).addEventListener('click', () => { this.editingId = module.id; this.render(); });
      actions.createEl('button', { text: t('copy') }).addEventListener('click', () => {
        void this.plugin.duplicateModule(module).then(() => this.render()).catch(error => new Notice(errorText(error)));
      });
      const deleteButton = actions.createEl('button', { text: t('delete'), cls: 'mod-warning' });
      deleteButton.addEventListener('click', () => { void this.handleModuleDelete(module); });
    }
  }

  private async handleModuleDelete(module: ModuleDefinition) {
    const counts = await this.plugin.countModuleInstances(module.id);
    new DeleteModuleModal(this.plugin.app, this.plugin.t, module, counts, async removeInstances => {
      try {
        if (removeInstances) {
          const result = await this.plugin.removeModuleInstances(module.id);
          if (result.failed.length) {
            new Notice(this.plugin.t('deleteModuleFailedInstances', { files: result.failed.join(', ') }));
            return;
          }
          new Notice(this.plugin.t('removedInstances', { instances: result.instances, notes: result.notes }));
        }
        await this.plugin.deleteModule(module);
        this.render();
      } catch (error) {
        new Notice(error instanceof Error ? error.message : this.plugin.t('deleteModuleFailed'));
      }
    }).open();
  }
}

interface NetworkSourceDraft {
  name: string;
  endpoint: string;
  method: 'GET' | 'POST';
  params: Array<{ key: string; value: string }>;
  receives: string;
  authEnabled: boolean;
  authName: string;
  authSecretRef: string;
  authPrefix: string;
}

interface NetworkModuleDraft {
  purpose: string;
  onOpen: boolean;
  minInterval: string;
  sources: NetworkSourceDraft[];
}

type NetworkBuildResult = { ok: true; externalData: ExternalDataDeclaration } | { ok: false; error: string };

function createNetworkDraft(module: ModuleDefinition): NetworkModuleDraft {
  const decl = module.externalData;
  return {
    purpose: decl?.purpose ?? '',
    onOpen: decl?.refresh?.onOpen ?? false,
    minInterval: String(decl?.refresh?.minIntervalSeconds ?? 300),
    sources: (decl?.sources ?? []).map(source => ({
      name: source.name,
      endpoint: source.endpoint,
      method: source.method,
      params: Object.entries(source.params ?? {}).map(([key, value]) => ({ key, value })),
      receives: source.receives.join(', '),
      authEnabled: Boolean(source.auth),
      authName: source.auth?.name ?? 'Authorization',
      authSecretRef: source.auth?.secretRef ?? '',
      authPrefix: source.auth ? (source.auth.prefix ?? '') : 'Bearer '
    }))
  };
}

function buildExternalDataFromDraft(module: ModuleDefinition, draft: NetworkModuleDraft, t: Translator): NetworkBuildResult {
  const purpose = draft.purpose.trim();
  if (!purpose) return { ok: false, error: t('errPurposeRequired') };
  const minIntervalSeconds = Number(draft.minInterval.trim());
  if (!Number.isInteger(minIntervalSeconds) || minIntervalSeconds < 30 || minIntervalSeconds > 86400) {
    return { ok: false, error: t('errIntervalRange') };
  }
  const sources: ExternalDataSource[] = [];
  for (const sourceDraft of draft.sources) {
    const endpoint = sourceDraft.endpoint.trim();
    let url: URL;
    try { url = new URL(endpoint); } catch { return { ok: false, error: t('errValidUrl', { source: sourceDraft.name }) }; }
    if (url.protocol !== 'https:') return { ok: false, error: t('errHttps', { source: sourceDraft.name }) };
    if (url.username || url.password || url.search || url.hash) {
      return { ok: false, error: t('errEndpointParts', { source: sourceDraft.name }) };
    }
    const params: Record<string, string> = {};
    const sends: string[] = [];
    for (const row of sourceDraft.params) {
      const key = row.key.trim();
      const value = row.value.trim();
      if (!key && !value) continue;
      if (!key) return { ok: false, error: t('errParamKeyRequired', { source: sourceDraft.name }) };
      if (!/^[A-Za-z0-9_.-]{1,64}$/.test(key)) return { ok: false, error: t('errParamKeyInvalid', { source: sourceDraft.name, key }) };
      if (Object.prototype.hasOwnProperty.call(params, key)) return { ok: false, error: t('errParamDuplicate', { source: sourceDraft.name, key }) };
      if (value.length > 500) return { ok: false, error: t('errParamTooLong', { source: sourceDraft.name, key }) };
      params[key] = value;
      const placeholder = /\{note\.([\p{L}\p{N}_-]+)\}/gu;
      let match: RegExpExecArray | null;
      while ((match = placeholder.exec(value)) !== null) {
        const prop = match[1];
        if (!sends.includes(prop)) sends.push(prop);
      }
    }
    const receives = sourceDraft.receives.split(/[,\n]/).map(item => item.trim()).filter(Boolean);
    if (!receives.length) return { ok: false, error: t('errReceivesRequired', { source: sourceDraft.name }) };
    const invalidReceive = receives.find(path => !/^[A-Za-z0-9_$-]+(?:\.[A-Za-z0-9_$-]+)*$/.test(path));
    if (invalidReceive) return { ok: false, error: t('errReceiveInvalid', { source: sourceDraft.name, field: invalidReceive }) };
    let auth: ExternalDataAuth | null = null;
    if (sourceDraft.authEnabled) {
      const name = sourceDraft.authName.trim();
      const secretRef = sourceDraft.authSecretRef.trim();
      const prefix = sourceDraft.authPrefix;
      if (!/^[A-Za-z][A-Za-z0-9-]{0,39}$/.test(name)) return { ok: false, error: t('errAuthHeaderInvalid', { source: sourceDraft.name }) };
      if (!/^[a-z0-9-]{1,64}$/.test(secretRef)) return { ok: false, error: t('errSecretRefInvalid', { source: sourceDraft.name }) };
      if (prefix.length > 20 || /[\r\n]/.test(prefix) || prefix.includes('\u0000')) return { ok: false, error: t('errAuthPrefixInvalid', { source: sourceDraft.name }) };
      auth = { type: 'header', name, secretRef, ...(prefix ? { prefix } : {}) };
    }
    const source: ExternalDataSource = {
      name: sourceDraft.name,
      endpoint,
      method: sourceDraft.method,
      sends,
      receives,
      ...(Object.keys(params).length ? { params } : {}),
      auth
    };
    sources.push(source);
  }
  const externalData: ExternalDataDeclaration = {
    purpose,
    sources,
    refresh: { onOpen: draft.onOpen, minIntervalSeconds }
  };
  if (!validateModule({ ...module, externalData })) return { ok: false, error: t('errCheckRequestSettings') };
  return { ok: true, externalData };
}

class NoteModulesSettingTab extends PluginSettingTab {
  private expandedNetworkModuleId: string | null = null;
  constructor(app: App, private readonly plugin: NoteModulesPlugin) { super(app, plugin); }
  override display() {
    const { containerEl } = this;
    containerEl.empty();
    new Setting(containerEl).setName(this.plugin.t('pluginName')).setHeading();
    this.displayLanguage(containerEl);
    this.displayAgentSkill(containerEl);
    this.displaySecrets(containerEl);
    this.displayNetworkRequests(containerEl);
    this.displayApprovals(containerEl);
  }

  private displayAgentSkill(containerEl: HTMLElement) {
    const t = this.plugin.t;
    new Setting(containerEl).setName(t('agentSkill')).setHeading();
    new Setting(containerEl)
      .setName(t('agentSkillInstallName'))
      .setDesc(t('agentSkillInstallDesc', { paths: AGENT_SKILL_PATHS.join(', ') }))
      .addButton(button => button.setButtonText(t('installAgentSkill')).onClick(async () => {
        const result = await this.plugin.ensureAgentSkill();
        if (result.failed.length) new Notice(t('agentSkillInstallFailed', { paths: result.failed.join(', ') }));
        else if (result.written.length) new Notice(t('agentSkillInstalledNotice', { paths: result.written.join(', ') }));
        else new Notice(t('agentSkillUpToDate'));
      }));
    new Setting(containerEl)
      .setName(t('quickStart'))
      .setDesc(t('quickStartSettingsDesc'))
      .addButton(button => button.setButtonText(t('openQuickStart')).onClick(() => this.plugin.openQuickStart()));
  }

  private displayLanguage(containerEl: HTMLElement) {
    const t = this.plugin.t;
    new Setting(containerEl)
      .setName(t('interfaceLanguage'))
      .setDesc(t('interfaceLanguageDesc'))
      .addDropdown(dropdown => dropdown
        .addOptions({ auto: t('languageAuto'), en: t('languageEnglish'), zh: t('languageChinese') })
        .setValue(this.plugin.languagePreference)
        .onChange(async value => {
          await this.plugin.setLanguage(value as LanguagePreference);
          new Notice(this.plugin.t('languageSaved'));
          this.display();
        }));
  }

  private displaySecrets(containerEl: HTMLElement) {
    const t = this.plugin.t;
    new Setting(containerEl).setName(t('apiSecrets')).setHeading();
    const refs = new Set<string>();
    for (const module of this.plugin.modules()) {
      for (const source of module.externalData?.sources ?? []) {
        if (source.auth) refs.add(source.auth.secretRef);
      }
    }
    if (!refs.size) containerEl.createEl('p', { text: t('noSecrets') });
    for (const ref of [...refs].sort()) {
      let value = this.plugin.getSecret(ref) ?? '';
      new Setting(containerEl)
        .setName(t('secretSettingName', { ref }))
        .setDesc(t('secretDesc'))
        .addText(text => {
          text.inputEl.type = 'password';
          text.setPlaceholder(t('secretPlaceholder'));
          text.setValue(value).onChange(next => value = next);
        })
        .addButton(button => button.setButtonText(t('save')).setCta().onClick(async () => {
          await this.plugin.setSecret(ref, value.trim());
          new Notice(value.trim() ? t('secretSaved', { ref }) : t('secretCleared', { ref }));
        }));
    }
  }

  private displayNetworkRequests(containerEl: HTMLElement) {
    const t = this.plugin.t;
    new Setting(containerEl).setName(t('networkRequests')).setHeading();
    const modules = this.plugin.modules().filter(module => module.externalData);
    if (!modules.length) {
      containerEl.createEl('p', { text: t('noNetworkRequests') });
      return;
    }
    containerEl.createEl('p', { text: t('networkRequestsHelp'), cls: 'note-modules-hint' });
    for (const module of modules) this.renderNetworkModule(containerEl, module);
  }

  private renderNetworkModule(containerEl: HTMLElement, module: ModuleDefinition) {
    const t = this.plugin.t;
    const draft = createNetworkDraft(module);
    const expanded = this.expandedNetworkModuleId === module.id;
    const section = containerEl.createDiv({ cls: `note-modules-network-module${expanded ? ' is-expanded' : ''}` });
    const sources = module.externalData?.sources ?? [];
    const approvedCount = sources.filter(source => this.plugin.isSourceApproved(module.id, source)).length;
    const sourceSummary = sources.length === 1 ? t('sourceCountOne') : t('sourceCountMany', { count: sources.length });
    const summary = `${sourceSummary} · ${t('approvedCount', { count: approvedCount })}`;
    new Setting(section)
      .setName(`${module.name} (${module.id})`)
      .setDesc(expanded ? summary : t('networkSummaryCollapsed', { summary }))
      .addButton(button => {
        button.setButtonText(expanded ? t('close') : t('configure')).onClick(() => {
          this.expandedNetworkModuleId = expanded ? null : module.id;
          this.display();
        });
        if (!expanded) button.setCta();
      });
    if (!expanded) return;
    const body = section.createDiv({ cls: 'note-modules-network-body' });
    new Setting(body)
      .setName(t('purpose'))
      .setDesc(t('purposeDesc'))
      .addText(text => text.setPlaceholder(t('purposePlaceholder')).setValue(draft.purpose).onChange(value => draft.purpose = value));
    new Setting(body)
      .setName(t('refreshOnOpen'))
      .setDesc(t('refreshOnOpenDesc'))
      .addToggle(toggle => toggle.setValue(draft.onOpen).onChange(value => draft.onOpen = value));
    new Setting(body)
      .setName(t('minRefreshInterval'))
      .setDesc(t('minRefreshIntervalDesc'))
      .addText(text => {
        text.inputEl.type = 'number';
        text.setValue(draft.minInterval).onChange(value => draft.minInterval = value);
      });
    for (const source of draft.sources) this.renderNetworkSource(body, module, source);
    new Setting(body).addButton(button => button.setButtonText(t('saveNetworkSettings')).setCta().onClick(async () => {
      const result = buildExternalDataFromDraft(module, draft, this.plugin.t);
      if (!result.ok) { new Notice(result.error); return; }
      const saved = await this.plugin.updateExternalData(module.id, result.externalData);
      if (!saved.ok) { new Notice(saved.error ?? this.plugin.t('couldNotSaveNetworkSettings')); return; }
      new Notice(this.plugin.t('savedNetworkSettings', { name: module.name }) + (saved.revokedApprovals ? this.plugin.t('savedNetworkSettingsApprovalReset') : ''));
      this.display();
    }));
  }

  private renderNetworkSource(section: HTMLElement, module: ModuleDefinition, sourceDraft: NetworkSourceDraft) {
    const t = this.plugin.t;
    const box = section.createDiv({ cls: 'note-modules-network-source' });
    new Setting(box).setName(t('sourceTitle', { name: sourceDraft.name })).setHeading();
    const originalSource = module.externalData?.sources.find(source => source.name === sourceDraft.name);
    const approved = Boolean(originalSource && this.plugin.isSourceApproved(module.id, originalSource));
    const approval = new Setting(box)
      .setName(t('approval'))
      .setDesc(approved ? t('approvedDesc') : t('notApprovedDesc'));
    if (approved) {
      approval.addButton(button => button.setButtonText(t('revokeApproval')).onClick(async () => {
        await this.plugin.revokeSource(module.id, sourceDraft.name);
        new Notice(t('approvalRevoked', { source: sourceDraft.name }));
        this.display();
      }));
    }
    new Setting(box)
      .setName(t('endpoint'))
      .setDesc(t('endpointDesc'))
      .addText(text => text.setPlaceholder('https://api.example.com/data').setValue(sourceDraft.endpoint).onChange(value => sourceDraft.endpoint = value));
    new Setting(box)
      .setName(t('method'))
      .setDesc(t('methodDesc'))
      .addDropdown(dropdown => dropdown.addOptions({ GET: 'GET', POST: 'POST' }).setValue(sourceDraft.method).onChange(value => sourceDraft.method = value as 'GET' | 'POST'));
    new Setting(box).setName(t('parameters')).setHeading();
    box.createEl('p', { text: t('parametersHelp'), cls: 'note-modules-hint' });
    const paramsEl = box.createDiv({ cls: 'note-modules-network-params' });
    const renderParams = () => {
      paramsEl.empty();
      for (const row of sourceDraft.params) {
        new Setting(paramsEl)
          .setClass('note-modules-param-row')
          .addText(text => text.setPlaceholder(t('paramKeyPlaceholder')).setValue(row.key).onChange(value => row.key = value))
          .addText(text => text.setPlaceholder(t('paramValuePlaceholder')).setValue(row.value).onChange(value => row.value = value))
          .addButton(button => button.setButtonText(t('remove')).onClick(() => {
            const index = sourceDraft.params.indexOf(row);
            if (index >= 0) sourceDraft.params.splice(index, 1);
            renderParams();
          }));
      }
      if (!sourceDraft.params.length) paramsEl.createEl('p', { text: t('noParameters'), cls: 'note-modules-hint' });
      new Setting(paramsEl).addButton(button => button.setButtonText(t('addParameter')).onClick(() => {
        sourceDraft.params.push({ key: '', value: '' });
        renderParams();
      }));
    };
    renderParams();
    new Setting(box)
      .setName(t('responseFields'))
      .setDesc(t('responseFieldsDesc'))
      .addText(text => text.setPlaceholder(t('responseFieldsPlaceholder')).setValue(sourceDraft.receives).onChange(value => sourceDraft.receives = value));
    const authFields = box.createDiv({ cls: 'note-modules-auth-fields' });
    const syncAuthVisibility = () => { authFields.style.display = sourceDraft.authEnabled ? '' : 'none'; };
    new Setting(box)
      .setName(t('headerAuth'))
      .setDesc(t('headerAuthDesc'))
      .addToggle(toggle => toggle.setValue(sourceDraft.authEnabled).onChange(value => {
        sourceDraft.authEnabled = value;
        syncAuthVisibility();
      }));
    new Setting(authFields)
      .setName(t('headerName'))
      .addText(text => text.setValue(sourceDraft.authName).onChange(value => sourceDraft.authName = value));
    new Setting(authFields)
      .setName(t('secretRef'))
      .setDesc(t('secretRefDesc'))
      .addText(text => text.setPlaceholder('weather-key').setValue(sourceDraft.authSecretRef).onChange(value => sourceDraft.authSecretRef = value));
    new Setting(authFields)
      .setName(t('prefix'))
      .addText(text => text.setPlaceholder('Bearer ').setValue(sourceDraft.authPrefix).onChange(value => sourceDraft.authPrefix = value));
    syncAuthVisibility();
  }

  private displayApprovals(containerEl: HTMLElement) {
    const t = this.plugin.t;
    new Setting(containerEl).setName(t('approvedSources')).setHeading();
    const consents = this.plugin.listConsents();
    if (!consents.length) containerEl.createEl('p', { text: t('noApprovedSources') });
    for (const consent of consents) {
      new Setting(containerEl)
        .setName(`${consent.moduleId} → ${consent.sourceName}`)
        .setDesc(`${consent.method} ${consent.endpoint}`)
        .addButton(button => button.setButtonText(t('revoke')).onClick(async () => {
          await this.plugin.revokeSource(consent.moduleId, consent.sourceName);
          this.display();
        }));
    }
  }
}

type TourStepId = 'setup' | 'drag' | 'allow' | 'done';

interface TourStepDefinition {
  id: TourStepId;
  titleKey: MessageKey;
  textKey?: MessageKey;
  targetSelector?: string;
}

const TOUR_STEPS: TourStepDefinition[] = [
  { id: 'setup', titleKey: 'quickStartStepSetupTitle' },
  { id: 'drag', titleKey: 'quickStartStepDragTitle', textKey: 'quickStartStepDrag', targetSelector: `.note-modules-card[data-module-id="${SAMPLE_MODULE_ID}"]` },
  { id: 'allow', titleKey: 'quickStartStepAllowTitle', textKey: 'quickStartStepAllow', targetSelector: '.note-modules-consent-allow' },
  { id: 'done', titleKey: 'quickStartStepDoneTitle', textKey: 'quickStartStepDone', targetSelector: `[data-note-module-instance="${SAMPLE_MODULE_ID}"] .note-modules-instance-delete` }
];

class QuickStartTour {
  private root: HTMLElement | null = null;
  private dim: HTMLElement | null = null;
  private spotlight: HTMLElement | null = null;
  private tooltip: HTMLElement | null = null;
  private arrow: HTMLElement | null = null;
  private timer: number | null = null;
  private index = 0;
  private instanceBaseline = 0;
  private finished = false;

  constructor(private readonly plugin: NoteModulesPlugin, private readonly doc: Document) {}

  start() {
    const body = this.doc.body;
    if (!body) return;
    this.root = body.createDiv({ cls: 'note-modules-tour' });
    this.dim = this.root.createDiv({ cls: 'note-modules-tour-dim' });
    this.spotlight = this.root.createDiv({ cls: 'note-modules-tour-spotlight' });
    this.tooltip = this.root.createDiv({ cls: 'note-modules-tour-tooltip' });
    this.arrow = this.root.createDiv({ cls: 'note-modules-tour-arrow' });
    this.doc.addEventListener('click', this.handleClick, true);
    this.setStep(0);
    this.timer = window.setInterval(() => this.tick(), 150);
  }

  finish() {
    if (this.finished) return;
    this.finished = true;
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    this.doc.removeEventListener('click', this.handleClick, true);
    this.root?.remove();
    this.root = null;
    this.dim = null;
    this.spotlight = null;
    this.tooltip = null;
    this.arrow = null;
  }

  private readonly handleClick = (event: Event) => {
    if (this.finished) return;
    const target = event.target as Element | null;
    if (!target || typeof target.closest !== 'function') return;
    const step = TOUR_STEPS[this.index];
    if (step.id === 'allow') {
      if (target.closest('.note-modules-consent-allow')) this.goTo(this.index + 1);
    } else if (step.id === 'done') {
      if (target.closest(`[data-note-module-instance="${SAMPLE_MODULE_ID}"] .note-modules-instance-delete`)) this.finish();
    }
  };

  private isSampleApproved(): boolean {
    const sample = this.plugin.moduleById(SAMPLE_MODULE_ID);
    const source = sample?.externalData?.sources.find(item => item.name === 'Open-Meteo');
    return Boolean(sample && source && this.plugin.isSourceApproved(sample.id, source));
  }

  private goTo(index: number) {
    if (this.finished) return;
    let next = Math.max(0, index);
    if (next >= TOUR_STEPS.length) {
      this.finish();
      return;
    }
    if (TOUR_STEPS[next].id === 'allow' && this.isSampleApproved()) next++;
    if (next >= TOUR_STEPS.length) {
      this.finish();
      return;
    }
    this.setStep(next);
  }

  private setStep(index: number) {
    if (this.finished) return;
    this.index = index;
    const step = TOUR_STEPS[index];
    if (step.id === 'drag') this.instanceBaseline = this.countInstances();
    this.renderTooltip(step);
    this.tick();
  }

  private renderTooltip(step: TourStepDefinition) {
    const tooltip = this.tooltip;
    if (!tooltip) return;
    const t = this.plugin.t;
    tooltip.empty();
    tooltip.createDiv({ cls: 'note-modules-tour-progress', text: t('quickStartProgress', { current: this.index + 1, total: TOUR_STEPS.length }) });
    tooltip.createEl('strong', { cls: 'note-modules-tour-title', text: t(step.titleKey) });
    if (step.id === 'setup') {
      tooltip.createEl('p', { text: t('quickStartStepSkill', { paths: AGENT_SKILL_PATHS.join(', ') }) });
      tooltip.createEl('p', { text: t('quickStartStepAgent') });
      tooltip.createEl('pre', { cls: 'note-modules-tour-prompt' }).createEl('code', { text: AGENT_SKILL_EXAMPLE_PROMPT });
      tooltip.createEl('p', { text: t('quickStartStepModule') });
    } else if (step.textKey) {
      tooltip.createEl('p', { text: t(step.textKey) });
    }
    const actions = tooltip.createDiv({ cls: 'note-modules-tour-actions' });
    const isLast = this.index === TOUR_STEPS.length - 1;
    actions.createEl('button', { text: t(isLast ? 'quickStartFinish' : 'quickStartNext'), cls: 'mod-cta' }).addEventListener('click', () => {
      if (isLast) this.finish();
      else this.goTo(this.index + 1);
    });
    actions.createEl('button', { text: t('quickStartExit') }).addEventListener('click', () => this.finish());
  }

  private tick() {
    if (this.finished || !this.root) return;
    const step = TOUR_STEPS[this.index];
    if (step.id === 'drag' && this.countInstances() > this.instanceBaseline) {
      this.goTo(this.index + 1);
      return;
    }
    const target = step.targetSelector ? this.findTarget(step.targetSelector) : null;
    const rect = target && typeof target.getBoundingClientRect === 'function' ? target.getBoundingClientRect() : null;
    if (rect && (rect.width > 0 || rect.height > 0)) this.showAround(rect);
    else this.showCentered();
  }

  private showAround(rect: DOMRect) {
    const { dim, spotlight, tooltip, arrow } = this;
    if (!dim || !spotlight || !tooltip || !arrow) return;
    dim.style.display = 'none';
    spotlight.style.display = 'block';
    const pad = 6;
    spotlight.style.left = `${Math.max(0, rect.left - pad)}px`;
    spotlight.style.top = `${Math.max(0, rect.top - pad)}px`;
    spotlight.style.width = `${rect.width + pad * 2}px`;
    spotlight.style.height = `${rect.height + pad * 2}px`;

    const view = this.doc.defaultView;
    const vw = Math.max(360, view?.innerWidth || 1200);
    const vh = Math.max(240, view?.innerHeight || 800);
    const tw = tooltip.offsetWidth || Math.min(340, vw - 24);
    const th = tooltip.offsetHeight || (TOUR_STEPS[this.index].id === 'setup' ? 300 : 190);
    const gap = 14;
    let placement: 'above' | 'below' = 'below';
    let top = rect.bottom + gap;
    if (top + th > vh - 12) {
      const above = rect.top - gap - th;
      if (above >= 12) {
        top = above;
        placement = 'above';
      } else {
        top = Math.max(12, Math.min(top, vh - th - 12));
      }
    }
    const left = Math.max(12, Math.min(rect.left + rect.width / 2 - tw / 2, vw - tw - 12));
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
    const arrowX = Math.max(left + 18, Math.min(rect.left + rect.width / 2, left + tw - 18));
    arrow.className = `note-modules-tour-arrow note-modules-tour-arrow-${placement === 'below' ? 'up' : 'down'}`;
    arrow.style.left = `${arrowX - 9}px`;
    arrow.style.top = placement === 'below' ? `${top - 8}px` : `${top + th - 1}px`;
    arrow.style.display = 'block';
  }

  private showCentered() {
    const { dim, spotlight, tooltip, arrow } = this;
    if (!dim || !spotlight || !tooltip || !arrow) return;
    dim.style.display = 'block';
    spotlight.style.display = 'none';
    arrow.style.display = 'none';
    const view = this.doc.defaultView;
    const vw = Math.max(360, view?.innerWidth || 1200);
    const vh = Math.max(240, view?.innerHeight || 800);
    const tw = tooltip.offsetWidth || Math.min(340, vw - 24);
    const th = tooltip.offsetHeight || (TOUR_STEPS[this.index].id === 'setup' ? 300 : 190);
    tooltip.style.left = `${Math.max(12, (vw - tw) / 2)}px`;
    tooltip.style.top = `${Math.max(12, (vh - th) / 2)}px`;
  }

  private countInstances() {
    return this.doc.querySelectorAll(`[data-note-module-instance="${SAMPLE_MODULE_ID}"]`).length;
  }

  private findTarget(selector: string): Element | null {
    const nodes = Array.from(this.doc.querySelectorAll(selector));
    return nodes.length ? nodes[nodes.length - 1] : null;
  }
}

class FetchConsentModal extends Modal {
  private settled = false;
  constructor(
    app: App,
    private readonly t: Translator,
    private readonly module: ModuleDefinition,
    private readonly source: ExternalDataSource,
    private readonly preview: SourcePreview,
    private readonly onResult: (approved: boolean) => void
  ) { super(app); }
  override onOpen() {
    const t = this.t;
    this.setTitle(t('consentTitle'));
    const { contentEl } = this;
    contentEl.createEl('p', { text: t('consentIntro', { module: this.module.name, source: this.source.name, purpose: this.preview.purpose }) });
    contentEl.createEl('p', { text: t('consentMethod', { method: this.preview.method }) });
    contentEl.createEl('p', { text: t('consentUrl', { url: this.preview.url }) });
    if (this.preview.body) contentEl.createEl('pre', { text: t('consentBody', { body: this.preview.body }) });
    contentEl.createEl('p', { text: t('consentSends', { fields: this.preview.sends.join(', ') || t('consentSendsNone') }) });
    contentEl.createEl('p', { text: t('consentReceives', { fields: this.preview.receives.join(', ') }) });
    if (this.source.auth) contentEl.createEl('p', { text: t('consentAuth', { secret: this.source.auth.secretRef }) });
    contentEl.createEl('p', { text: t('consentNote'), cls: 'note-modules-hint' });
    const actions = contentEl.createDiv({ cls: 'note-modules-delete-actions' });
    actions.createEl('button', { text: t('allowSource'), cls: 'mod-cta note-modules-consent-allow' }).addEventListener('click', () => this.choose(true));
    actions.createEl('button', { text: t('cancel') }).addEventListener('click', () => this.choose(false));
  }
  private choose(approved: boolean) {
    if (this.settled) return;
    this.settled = true;
    this.onResult(approved);
    this.close();
  }
  override onClose() {
    if (!this.settled) { this.settled = true; this.onResult(false); }
    this.contentEl.empty();
  }
}

class DeleteModuleModal extends Modal {
  constructor(
    app: App,
    private readonly t: Translator,
    private readonly module: ModuleDefinition,
    private readonly counts: { notes: number; instances: number },
    private readonly onDelete: (removeInstances: boolean) => Promise<void>
  ) { super(app); }
  override onOpen() {
    const t = this.t;
    this.setTitle(t('deleteModuleTitle', { name: this.module.name }));
    this.contentEl.createEl('p', { text: t('deleteModuleIntro') });
    if (this.counts.instances > 0) {
      this.contentEl.createEl('p', { text: t('deleteModuleFound', { instances: this.counts.instances, notes: this.counts.notes }) });
      this.contentEl.createEl('p', { text: t('deleteModuleAsk'), cls: 'note-modules-hint' });
    } else {
      this.contentEl.createEl('p', { text: t('deleteModuleNone') });
    }
    const actions = this.contentEl.createDiv({ cls: 'note-modules-delete-actions' });
    if (this.counts.instances > 0) {
      actions.createEl('button', { text: t('deleteModuleAndInstances'), cls: 'mod-warning' }).addEventListener('click', () => this.confirmDelete(true));
    }
    actions.createEl('button', { text: t(this.counts.instances > 0 ? 'deleteModuleOnly' : 'deleteModule'), cls: 'mod-warning' }).addEventListener('click', () => this.confirmDelete(false));
    actions.createEl('button', { text: t('cancel') }).addEventListener('click', () => this.close());
  }
  private confirmDelete(removeInstances: boolean) {
    this.close();
    void this.onDelete(removeInstances).catch(error => new Notice(errorText(error)));
  }
  override onClose() { this.contentEl.empty(); }
}

class DeleteInstanceModal extends Modal {
  constructor(app: App, private readonly t: Translator, private readonly file: TFile, private readonly module: ModuleDefinition, private readonly remove: (removeBoundData: boolean) => Promise<void>) { super(app); }
  override onOpen() {
    const t = this.t;
    this.setTitle(t('deleteInstanceTitle'));
    this.contentEl.createEl('p', { text: t('deleteInstanceFromNote', { note: this.file.basename }) });
    this.contentEl.createEl('p', { text: t('deleteInstanceDataInfo', { properties: modulePropertyPaths(this.module).join(', ') || t('noBoundProperties') }) });
    const actions = this.contentEl.createDiv({ cls: 'note-modules-delete-actions' });
    const keep = actions.createEl('button', { text: t('deleteInstanceKeepData') });
    keep.addEventListener('click', () => { void this.removeAndClose(false); });
    const clear = actions.createEl('button', { text: t('deleteInstanceAndData'), cls: 'mod-warning' });
    clear.addEventListener('click', () => { void this.removeAndClose(true); });
    actions.createEl('button', { text: t('cancel') }).addEventListener('click', () => this.close());
  }
  private async removeAndClose(removeBoundData: boolean) {
    try {
      await this.remove(removeBoundData);
      this.close();
    } catch (error) {
      new Notice(errorText(error));
    }
  }
  override onClose() { this.contentEl.empty(); }
}
