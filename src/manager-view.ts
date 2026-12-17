import { ItemView, Notice, Setting, WorkspaceLeaf } from 'obsidian';
import { ModuleDefinition, validateModule } from './schema';
import { DRAG_MIME, VIEW_TYPE, errorText, moduleBlock } from './shared';
import { DeleteModuleModal } from './modals';
import type NoteModulesPlugin from './plugin';

export default class ModuleManagerView extends ItemView {
  private editingId: string | null = null;
  private draggingModuleId: string | null = null;
  constructor(leaf: WorkspaceLeaf, private readonly plugin: NoteModulesPlugin) { super(leaf); }
  override getViewType() { return VIEW_TYPE; }
  override getDisplayText() { return 'Agent Widgets'; }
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
