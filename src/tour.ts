import { SAMPLE_MODULE_ID } from './sample-module';
import type { MessageKey } from './i18n';
import { AGENT_SKILL_EXAMPLE_PROMPT, AGENT_SKILL_PATHS } from './shared';
import type NoteModulesPlugin from './plugin';

type TourStepId = 'intro' | 'drag' | 'allow' | 'done' | 'create';

interface TourStepDefinition {
  id: TourStepId;
  titleKey: MessageKey;
  textKey?: MessageKey;
  targetSelector?: string;
}

const TOUR_STEPS: TourStepDefinition[] = [
  { id: 'intro', titleKey: 'quickStartStepIntroTitle', textKey: 'quickStartStepIntro' },
  { id: 'drag', titleKey: 'quickStartStepDragTitle', textKey: 'quickStartStepDrag', targetSelector: `.note-modules-card[data-module-id="${SAMPLE_MODULE_ID}"]` },
  { id: 'allow', titleKey: 'quickStartStepAllowTitle', textKey: 'quickStartStepAllow', targetSelector: '.note-modules-consent-allow' },
  { id: 'done', titleKey: 'quickStartStepDoneTitle', textKey: 'quickStartStepDone', targetSelector: `[data-note-module-instance="${SAMPLE_MODULE_ID}"]` },
  { id: 'create', titleKey: 'quickStartStepCreateTitle' }
];

export default class QuickStartTour {
  private root: HTMLElement | null = null;
  private dim: HTMLElement | null = null;
  private spotlight: HTMLElement | null = null;
  private tooltip: HTMLElement | null = null;
  private arrow: HTMLElement | null = null;
  private timer: number | null = null;
  private copyResetTimer: number | null = null;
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
    if (this.copyResetTimer !== null) {
      window.clearTimeout(this.copyResetTimer);
      this.copyResetTimer = null;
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
    if (step.id === 'allow' && target.closest('.note-modules-consent-allow')) this.goTo(this.index + 1);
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
    if (step.id === 'intro') {
      tooltip.createEl('p', { text: t('quickStartStepPlugin') });
      if (step.textKey) tooltip.createEl('p', { text: t(step.textKey) });
    } else if (step.id === 'create') {
      tooltip.createEl('p', { text: t('quickStartStepSkill', { paths: AGENT_SKILL_PATHS.join(', ') }) });
      tooltip.createEl('p', { text: t('quickStartStepAgent') });
      const promptBar = tooltip.createDiv({ cls: 'note-modules-tour-prompt-bar' });
      const copyButton = promptBar.createEl('button', { text: t('quickStartCopyPrompt'), cls: 'note-modules-tour-copy' });
      copyButton.addEventListener('click', () => { void this.copyPrompt(copyButton); });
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

  private async copyPrompt(button: HTMLButtonElement): Promise<void> {
    const t = this.plugin.t;
    let copied = false;
    try {
      const clipboard = this.doc.defaultView?.navigator?.clipboard;
      if (clipboard && typeof clipboard.writeText === 'function') {
        await clipboard.writeText(AGENT_SKILL_EXAMPLE_PROMPT);
        copied = true;
      }
    } catch { /* Fall through to the selection-based copy below. */ }
    if (!copied) {
      try {
        const area = this.doc.createElement('textarea');
        area.value = AGENT_SKILL_EXAMPLE_PROMPT;
        area.setAttribute('readonly', '');
        area.setCssStyles({ position: 'fixed', left: '-9999px', opacity: '0' });
        this.doc.body.appendChild(area);
        area.select();
        copied = typeof (this.doc as Document & { execCommand?: (command: string) => boolean }).execCommand === 'function'
          && (this.doc as Document & { execCommand: (command: string) => boolean }).execCommand('copy');
        area.remove();
      } catch { copied = false; }
    }
    button.textContent = t(copied ? 'quickStartPromptCopied' : 'quickStartCopyFailed');
    if (this.copyResetTimer !== null) window.clearTimeout(this.copyResetTimer);
    this.copyResetTimer = window.setTimeout(() => {
      this.copyResetTimer = null;
      if (button.isConnected) button.textContent = t('quickStartCopyPrompt');
    }, 2000);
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
    dim.setCssStyles({ display: 'none' });
    const pad = 6;
    spotlight.setCssStyles({
      display: 'block',
      left: `${Math.max(0, rect.left - pad)}px`,
      top: `${Math.max(0, rect.top - pad)}px`,
      width: `${rect.width + pad * 2}px`,
      height: `${rect.height + pad * 2}px`
    });

    const view = this.doc.defaultView;
    const vw = Math.max(360, view?.innerWidth || 1200);
    const vh = Math.max(240, view?.innerHeight || 800);
    const tw = tooltip.offsetWidth || Math.min(340, vw - 24);
    const th = tooltip.offsetHeight || (TOUR_STEPS[this.index].id === 'create' ? 300 : 190);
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
    tooltip.setCssStyles({ left: `${left}px`, top: `${top}px` });
    const arrowX = Math.max(left + 18, Math.min(rect.left + rect.width / 2, left + tw - 18));
    arrow.className = `note-modules-tour-arrow note-modules-tour-arrow-${placement === 'below' ? 'up' : 'down'}`;
    arrow.setCssStyles({
      left: `${arrowX - 9}px`,
      top: placement === 'below' ? `${top - 8}px` : `${top + th - 1}px`,
      display: 'block'
    });
  }

  private showCentered() {
    const { dim, spotlight, tooltip, arrow } = this;
    if (!dim || !spotlight || !tooltip || !arrow) return;
    dim.setCssStyles({ display: 'block' });
    spotlight.setCssStyles({ display: 'none' });
    arrow.setCssStyles({ display: 'none' });
    const view = this.doc.defaultView;
    const vw = Math.max(360, view?.innerWidth || 1200);
    const vh = Math.max(240, view?.innerHeight || 800);
    const tw = tooltip.offsetWidth || Math.min(340, vw - 24);
    const th = tooltip.offsetHeight || (TOUR_STEPS[this.index].id === 'create' ? 300 : 190);
    tooltip.setCssStyles({
      left: `${Math.max(12, (vw - tw) / 2)}px`,
      top: `${Math.max(12, (vh - th) / 2)}px`
    });
  }

  private countInstances() {
    return this.doc.querySelectorAll(`[data-note-module-instance="${SAMPLE_MODULE_ID}"]`).length;
  }

  private findTarget(selector: string): Element | null {
    const nodes = Array.from(this.doc.querySelectorAll(selector));
    return nodes.length ? nodes[nodes.length - 1] : null;
  }
}
