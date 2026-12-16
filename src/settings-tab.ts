import { App, Notice, PluginSettingTab, Setting } from 'obsidian';
import type { SettingDefinitionItem } from 'obsidian';
import { ModuleDefinition } from './schema';
import type { LanguagePreference } from './i18n';
import { AGENT_SKILL_PATHS } from './shared';
import { NetworkSourceDraft, buildExternalDataFromDraft, createNetworkDraft } from './network-draft';
import type NoteModulesPlugin from './plugin';

export default class NoteModulesSettingTab extends PluginSettingTab {
  private expandedNetworkModuleId: string | null = null;
  constructor(app: App, private readonly plugin: NoteModulesPlugin) { super(app, plugin); }

  override display() {
    this.renderImperative();
  }

  override getSettingDefinitions(): SettingDefinitionItem[] {
    const t = this.plugin.t;
    const refs = this.secretRefs();
    const modules = this.networkModules();
    const consents = this.plugin.listConsents();
    return [
      {
        type: 'group',
        heading: t('pluginName'),
        items: [
          { name: t('interfaceLanguage'), desc: t('interfaceLanguageDesc'), render: (setting: Setting) => this.configureLanguage(setting) },
          { name: t('allowScripts'), desc: t('allowScriptsDesc'), render: (setting: Setting) => this.configureAllowScripts(setting) }
        ]
      },
      {
        type: 'group',
        heading: t('agentSkill'),
        items: [
          { name: t('agentSkillInstallName'), desc: t('agentSkillInstallDesc', { paths: AGENT_SKILL_PATHS.join(', ') }), render: (setting: Setting) => this.configureAgentSkill(setting) },
          { name: t('quickStart'), desc: t('quickStartSettingsDesc'), render: (setting: Setting) => this.configureQuickStart(setting) }
        ]
      },
      {
        type: 'group',
        heading: t('apiSecrets'),
        items: refs.length
          ? refs.map(ref => ({
              name: t('secretSettingName', { ref }),
              desc: t('secretDesc'),
              render: (setting: Setting) => this.configureSecret(setting, ref)
            }))
          : [{ name: t('noSecrets') }]
      },
      {
        type: 'group',
        heading: t('networkRequests'),
        items: modules.length
          ? [
              {
                name: t('networkRequestsHelp'),
                searchable: false,
                render: (setting: Setting) => this.mountBlock(setting, host => {
                  host.createEl('p', { text: t('networkRequestsHelp'), cls: 'note-modules-hint' });
                })
              },
              ...modules.map(module => ({
                name: `${module.name} (${module.id})`,
                desc: this.networkModuleSummary(module),
                render: (setting: Setting) => this.mountBlock(setting, host => this.buildNetworkModuleCard(host, module))
              }))
            ]
          : [{ name: t('noNetworkRequests') }]
      },
      {
        type: 'group',
        heading: t('approvedSources'),
        items: consents.length
          ? consents.map(consent => ({
              name: `${consent.moduleId} → ${consent.sourceName}`,
              desc: `${consent.method} ${consent.endpoint}`,
              render: (setting: Setting) => this.configureApproval(setting, consent)
            }))
          : [{ name: t('noApprovedSources') }]
      }
    ];
  }

  private renderImperative() {
    const { containerEl } = this;
    const t = this.plugin.t;
    containerEl.empty();
    new Setting(containerEl).setName(t('pluginName')).setHeading();
    this.configureLanguage(new Setting(containerEl));
    this.configureAllowScripts(new Setting(containerEl));
    new Setting(containerEl).setName(t('agentSkill')).setHeading();
    this.configureAgentSkill(new Setting(containerEl));
    this.configureQuickStart(new Setting(containerEl));
    new Setting(containerEl).setName(t('apiSecrets')).setHeading();
    const refs = this.secretRefs();
    if (!refs.length) containerEl.createEl('p', { text: t('noSecrets') });
    for (const ref of refs) this.configureSecret(new Setting(containerEl), ref);
    new Setting(containerEl).setName(t('networkRequests')).setHeading();
    const modules = this.networkModules();
    if (!modules.length) containerEl.createEl('p', { text: t('noNetworkRequests') });
    else {
      containerEl.createEl('p', { text: t('networkRequestsHelp'), cls: 'note-modules-hint' });
      for (const module of modules) this.buildNetworkModuleCard(containerEl, module);
    }
    new Setting(containerEl).setName(t('approvedSources')).setHeading();
    const consents = this.plugin.listConsents();
    if (!consents.length) containerEl.createEl('p', { text: t('noApprovedSources') });
    for (const consent of consents) this.configureApproval(new Setting(containerEl), consent);
  }

  private refreshTab() {
    const tab = this as unknown as { update?: () => void };
    if (typeof tab.update === 'function') tab.update.call(this);
    else this.renderImperative();
  }

  private secretRefs(): string[] {
    const refs = new Set<string>();
    for (const module of this.plugin.modules()) {
      for (const source of module.externalData?.sources ?? []) {
        if (source.auth) refs.add(source.auth.secretRef);
      }
    }
    return [...refs].sort();
  }

  private networkModules(): ModuleDefinition[] {
    return this.plugin.modules().filter(module => module.externalData);
  }

  private networkModuleSummary(module: ModuleDefinition): string {
    const t = this.plugin.t;
    const sources = module.externalData?.sources ?? [];
    const approvedCount = sources.filter(source => this.plugin.isSourceApproved(module.id, source)).length;
    const sourceSummary = sources.length === 1 ? t('sourceCountOne') : t('sourceCountMany', { count: sources.length });
    return `${sourceSummary} · ${t('approvedCount', { count: approvedCount })}`;
  }

  private configureLanguage(setting: Setting) {
    const t = this.plugin.t;
    setting
      .setName(t('interfaceLanguage'))
      .setDesc(t('interfaceLanguageDesc'))
      .addDropdown(dropdown => dropdown
        .addOptions({ auto: t('languageAuto'), en: t('languageEnglish'), zh: t('languageChinese') })
        .setValue(this.plugin.languagePreference)
        .onChange(async value => {
          await this.plugin.setLanguage(value as LanguagePreference);
          new Notice(this.plugin.t('languageSaved'));
          this.refreshTab();
        }));
  }

  private configureAllowScripts(setting: Setting) {
    const t = this.plugin.t;
    setting
      .setName(t('allowScripts'))
      .setDesc(t('allowScriptsDesc'))
      .addToggle(toggle => toggle.setValue(this.plugin.allowScripts).onChange(async value => {
        await this.plugin.setAllowScripts(value);
        new Notice(this.plugin.t(value ? 'scriptsEnabled' : 'scriptsDisabledNotice'));
      }));
  }

  private configureAgentSkill(setting: Setting) {
    const t = this.plugin.t;
    setting
      .setName(t('agentSkillInstallName'))
      .setDesc(t('agentSkillInstallDesc', { paths: AGENT_SKILL_PATHS.join(', ') }))
      .addButton(button => button.setButtonText(t('installAgentSkill')).onClick(async () => {
        const result = await this.plugin.ensureAgentSkill();
        if (result.failed.length) new Notice(t('agentSkillInstallFailed', { paths: result.failed.join(', ') }));
        else if (result.written.length) new Notice(t('agentSkillInstalledNotice', { paths: result.written.join(', ') }));
        else new Notice(t('agentSkillUpToDate'));
      }));
  }

  private configureQuickStart(setting: Setting) {
    const t = this.plugin.t;
    setting
      .setName(t('quickStart'))
      .setDesc(t('quickStartSettingsDesc'))
      .addButton(button => button.setButtonText(t('openQuickStart')).onClick(() => this.plugin.openQuickStart()));
  }

  private configureSecret(setting: Setting, ref: string) {
    const t = this.plugin.t;
    let value = this.plugin.getSecret(ref) ?? '';
    setting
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

  private configureApproval(setting: Setting, consent: { moduleId: string; sourceName: string; method: string; endpoint: string }) {
    const t = this.plugin.t;
    setting
      .setName(`${consent.moduleId} → ${consent.sourceName}`)
      .setDesc(`${consent.method} ${consent.endpoint}`)
      .addButton(button => button.setButtonText(t('revoke')).onClick(async () => {
        await this.plugin.revokeSource(consent.moduleId, consent.sourceName);
        this.refreshTab();
      }));
  }

  private mountBlock(setting: Setting, build: (host: HTMLElement) => void) {
    const host = setting.settingEl;
    host.empty();
    host.addClass('note-modules-render-block');
    build(host);
  }

  private buildNetworkModuleCard(host: HTMLElement, module: ModuleDefinition) {
    const t = this.plugin.t;
    const draft = createNetworkDraft(module);
    const expanded = this.expandedNetworkModuleId === module.id;
    const section = host.createDiv({ cls: `note-modules-network-module${expanded ? ' is-expanded' : ''}` });
    const summary = this.networkModuleSummary(module);
    new Setting(section)
      .setName(`${module.name} (${module.id})`)
      .setDesc(expanded ? summary : t('networkSummaryCollapsed', { summary }))
      .addButton(button => {
        button.setButtonText(expanded ? t('close') : t('configure')).onClick(() => {
          this.expandedNetworkModuleId = expanded ? null : module.id;
          this.refreshTab();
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
      this.refreshTab();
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
        this.refreshTab();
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
    const syncAuthVisibility = () => { authFields.setCssStyles({ display: sourceDraft.authEnabled ? '' : 'none' }); };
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
}
