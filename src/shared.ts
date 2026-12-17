import type { Editor, EditorPosition, MarkdownView } from 'obsidian';
import { isValidPropertyName, MODULE_BLOCK_LANGUAGE, type ModuleBlockRange, type ModuleDefinition } from './schema';
import type { LanguagePreference } from './i18n';

export interface SourceConsent { endpoint: string; method: string; approvedAt: string }
export interface StoredData { secrets: Record<string, string>; consents: Record<string, SourceConsent>; moduleOrder: string[]; scriptStorage: Record<string, Record<string, unknown>>; language: LanguagePreference; allowScripts: boolean; quickStartSeen: boolean; sampleModuleSeeded: boolean; exampleNoteSeeded: boolean }
export interface InstanceDragState {
  filePath: string;
  element: HTMLElement;
  getSection: () => ModuleBlockRange | null;
}

export interface EditorLineDrop {
  line: number;
  top: number;
  left: number;
  width: number;
}

export interface CodeMirrorLine {
  from: number;
  to: number;
  number: number;
}

export interface CodeMirrorView {
  state?: { doc?: { length: number; lines: number; lineAt(offset: number): CodeMirrorLine } };
  contentDOM?: HTMLElement;
  posAtCoords?: (coords: { x: number; y: number }) => number | null;
  coordsAtPos?: (offset: number) => { left: number; right: number; top: number; bottom: number } | null;
}

export const VIEW_TYPE = 'note-modules-manager';
export const MODULE_EVENT = 'note-modules-module-state';
export const LANGUAGE_EVENT = 'note-modules-language-changed';
export const SCRIPT_SETTING_EVENT = 'note-modules-script-setting-changed';
export const DRAG_MIME = 'application/x-note-module';
export const INSTANCE_DRAG_MIME = 'application/x-note-module-instance';
export const MAX_NETWORK_RESPONSE_BYTES = 100 * 1024;
export const FETCH_TIMEOUT_MS = 15000;
export const PROPERTY_REFRESH_DEBOUNCE_MS = 250;
export const MODULE_POLL_INTERVAL_MS = 1500;
export const AGENT_SKILL_PATHS = [
  '.agents/skills/note-modules/SKILL.md',
  '.claude/skills/note-modules/SKILL.md'
] as const;
export const EXAMPLE_NOTE_PATH = 'Agent Widgets Example.md';
export const AGENT_SKILL_EXAMPLE_PROMPT = 'Create a reading focus module for this note. Track pages_read from 0 to 30 with a progress display, an "Add 1 page" button, a reset button, a 25-minute timer, and a checklist stored in reading_preflight as a list.';

export function moduleBlock(moduleId: string) { return `\n\n\`\`\`${MODULE_BLOCK_LANGUAGE}\n${JSON.stringify({ id: moduleId })}\n\`\`\`\n`; }

export function parseLanguagePreference(value: unknown): LanguagePreference { return value === 'en' || value === 'zh' ? value : 'auto'; }
export function parseModuleRefId(raw: string): string | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !('id' in parsed)) return null;
    const id = parsed.id;
    return typeof id === 'string' ? id : null;
  } catch { return null; }
}
export function errorText(error: unknown): string { return error instanceof Error ? error.message : String(error); }

export function textPosition(text: string, offset: number) {
  const before = text.slice(0, offset);
  const lastBreak = before.lastIndexOf('\n');
  return { line: before.split('\n').length - 1, ch: lastBreak < 0 ? offset : offset - lastBreak - 1 };
}

export interface TextChange {
  prefix: number;
  suffix: number;
  from: EditorPosition;
  to: EditorPosition;
  inserted: string;
}

export function computeTextChange(oldText: string, newText: string): TextChange | null {
  if (oldText === newText) return null;
  const maxPrefix = Math.min(oldText.length, newText.length);
  let prefix = 0;
  while (prefix < maxPrefix && oldText[prefix] === newText[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < oldText.length - prefix &&
    suffix < newText.length - prefix &&
    oldText[oldText.length - 1 - suffix] === newText[newText.length - 1 - suffix]
  ) suffix++;
  return {
    prefix,
    suffix,
    from: textPosition(oldText, prefix),
    to: textPosition(oldText, oldText.length - suffix),
    inserted: newText.slice(prefix, newText.length - suffix)
  };
}

export function applyEditorText(editor: Editor, oldText: string, newText: string) {
  const change = computeTextChange(oldText, newText);
  if (!change) return;
  editor.replaceRange(change.inserted, change.from, change.to);
}

export function getEditorScroller(view: MarkdownView): HTMLElement | null {
  const container = view.containerEl as HTMLElement | undefined;
  if (!container || typeof container.querySelector !== 'function') return null;
  return container.querySelector<HTMLElement>('.cm-scroller');
}

export function getEditorCodeMirror(view: MarkdownView): CodeMirrorView | null {
  const editor = view.editor as (Editor & { cm?: CodeMirrorView }) | undefined;
  if (editor?.cm) return editor.cm;
  const mode = view.currentMode as ({ cm?: CodeMirrorView } | undefined);
  return mode?.cm ?? null;
}

export function resolveEditorLineDrop(view: MarkdownView, clientX: number, clientY: number): EditorLineDrop | null {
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

export function cloneValue(value: unknown): unknown {
  return Array.isArray(value) ? (value as unknown[]).slice() : value;
}

export function formatDisplayValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map(item => formatDisplayValue(item)).join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function parseAttributeNumber(el: Element, name: string): number | undefined {
  const raw = el.getAttribute(name);
  if (raw === null || raw.trim() === '') return undefined;
  const numeric = Number(raw);
  return Number.isFinite(numeric) ? numeric : undefined;
}

export function coerceAttributeValue(raw: string | null): unknown {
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

export function parseTimerSeconds(raw: string | null): number | null {
  if (raw === null) return null;
  const value = Number(raw.trim());
  return Number.isInteger(value) && value >= 1 && value <= 86400 ? value : null;
}

export function formatTimer(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  return `${Math.floor(safe / 60).toString().padStart(2, '0')}:${(safe % 60).toString().padStart(2, '0')}`;
}

export function modulePropertyPaths(module: ModuleDefinition): string[] {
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

export interface SourcePreview {
  method: string;
  url: string;
  body?: string;
  sends: string[];
  receives: string[];
  purpose: string;
}
