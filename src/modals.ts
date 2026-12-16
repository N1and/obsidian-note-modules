import { App, Modal, Notice, TFile } from 'obsidian';
import { ExternalDataSource, ModuleDefinition } from './schema';
import type { Translator } from './i18n';
import { errorText, modulePropertyPaths } from './shared';
import type { SourcePreview } from './shared';

export class FetchConsentModal extends Modal {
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

export class DeleteModuleModal extends Modal {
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

export class DeleteInstanceModal extends Modal {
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
