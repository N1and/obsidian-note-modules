export const MODULE_FOLDER = '.note-modules';
export const MODULE_BLOCK_LANGUAGE = 'note-module';
const MODULE_FENCE = /^```note-module\s*$/;

export const MODULE_PROPERTY_RE = /^[\p{L}\p{N}_-]+$/u;
export const MAX_VIEW_HTML = 20000;
export const MAX_VIEW_CSS = 12000;
export const MAX_VIEW_SCRIPT = 30000;
export type ScriptPermission = 'note.read' | 'note.write' | 'storage';
const SCRIPT_PERMISSIONS = new Set<string>(['note.read', 'note.write', 'storage']);
const MAX_PARAM_VALUE = 500;
const RESERVED_HEADER_NAMES = new Set(['host', 'cookie', 'content-length', 'origin', 'referer', 'connection', 'upgrade-insecure-requests']);

export function isValidPropertyName(name: string): boolean {
  return typeof name === 'string' && MODULE_PROPERTY_RE.test(name);
}

export function moduleFilePath(id: string): string {
  return `${MODULE_FOLDER}/${id}.json`;
}

export function isModuleFilePath(path: string): boolean {
  const prefix = `${MODULE_FOLDER}/`;
  return path.startsWith(prefix) && !path.slice(prefix.length).includes('/') && path.toLowerCase().endsWith('.json');
}

export function serializeModule(module: ModuleDefinition): string {
  return `${JSON.stringify(module, null, 2)}\n`;
}

export function parseModuleFile(text: string): ModuleDefinition | null {
  try {
    const value: unknown = JSON.parse(text);
    return validateModule(value) ? value : null;
  } catch {
    return null;
  }
}

function moduleBlockId(lines: string[], start: number, end: number): string | null {
  if (start + 1 >= end) return null;
  try {
    const ref: unknown = JSON.parse(lines[start + 1].trim());
    if (!ref || typeof ref !== 'object') return null;
    const id = (ref as { id?: unknown }).id;
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
}

export function countModuleBlocks(source: string, moduleId: string): number {
  const lines = source.split(/\r?\n/);
  let count = 0;
  for (let i = 0; i < lines.length; i++) {
    if (!MODULE_FENCE.test(lines[i].trim())) continue;
    let end = i + 1;
    while (end < lines.length && !/^```\s*$/.test(lines[end].trim())) end++;
    if (end >= lines.length) continue;
    if (moduleBlockId(lines, i, end) === moduleId) count++;
    i = end;
  }
  return count;
}

export function removeModuleBlocks(source: string, moduleId: string): { text: string; removed: number } {
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const lines = source.split(/\r?\n/);
  const kept: string[] = [];
  let removed = 0;
  for (let i = 0; i < lines.length; i++) {
    if (!MODULE_FENCE.test(lines[i].trim())) { kept.push(lines[i]); continue; }
    let end = i + 1;
    while (end < lines.length && !/^```\s*$/.test(lines[end].trim())) end++;
    if (end < lines.length && moduleBlockId(lines, i, end) === moduleId) {
      removed++;
      i = end;
      continue;
    }
    kept.push(lines[i]);
  }
  return { text: kept.join(eol), removed };
}

export interface ModuleBlockRange {
  lineStart: number;
  lineEnd: number;
}

export interface ModuleBlockMoveResult {
  text: string;
  changed: boolean;
}

interface ScannedModuleBlock {
  id: string;
  start: number;
  end: number;
}

function scanModuleBlocks(lines: string[]): ScannedModuleBlock[] {
  const blocks: ScannedModuleBlock[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!MODULE_FENCE.test(lines[i].trim())) continue;
    let end = i + 1;
    while (end < lines.length && !/^```\s*$/.test(lines[end].trim())) end++;
    if (end >= lines.length) break;
    const id = moduleBlockId(lines, i, end);
    if (id) blocks.push({ id, start: i, end });
    i = end;
  }
  return blocks;
}

function blockAtRange(blocks: ScannedModuleBlock[], range: ModuleBlockRange | null): ScannedModuleBlock | null {
  if (!range) return null;
  return blocks.find(block => range.lineStart >= block.start && range.lineStart <= block.end) ?? null;
}

export function moveModuleBlock(
  source: string,
  dragged: ModuleBlockRange | null,
  target: ModuleBlockRange | null,
  placeBefore: boolean
): ModuleBlockMoveResult | null {
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const lines = source.split(/\r?\n/);
  const blocks = scanModuleBlocks(lines);
  const draggedBlock = blockAtRange(blocks, dragged);
  const targetBlock = blockAtRange(blocks, target);
  if (!draggedBlock || !targetBlock || draggedBlock === targetBlock) return null;

  const isBlank = (line: string | undefined) => line !== undefined && line.trim() === '';
  const blockLines = lines.slice(draggedBlock.start, draggedBlock.end + 1);
  let removeStart = draggedBlock.start;
  let removeEnd = draggedBlock.end;
  if (isBlank(lines[removeEnd + 1]) && removeEnd + 2 < lines.length) removeEnd += 1;
  else if (removeStart > 0 && isBlank(lines[removeStart - 1])) removeStart -= 1;
  const removedCount = removeEnd - removeStart + 1;
  const remaining = [...lines.slice(0, removeStart), ...lines.slice(removeEnd + 1)];

  if (removeEnd >= targetBlock.start && removeStart <= targetBlock.end) return null;
  let targetStart = targetBlock.start;
  let targetEnd = targetBlock.end;
  if (removeEnd < targetBlock.start) {
    targetStart -= removedCount;
    targetEnd -= removedCount;
  }

  const insertAt = placeBefore ? targetStart : targetEnd + 1;
  const insertLines = [...blockLines];
  if (insertAt > 0 && !isBlank(remaining[insertAt - 1])) insertLines.unshift('');
  if (insertAt < remaining.length && !isBlank(remaining[insertAt])) insertLines.push('');
  const text = [...remaining.slice(0, insertAt), ...insertLines, ...remaining.slice(insertAt)].join(eol);
  return { text, changed: text !== source };
}

export function moveModuleBlockToLine(
  source: string,
  dragged: ModuleBlockRange | null,
  insertLine: number
): ModuleBlockMoveResult | null {
  if (!Number.isInteger(insertLine)) return null;
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const lines = source.split(/\r?\n/);
  const blocks = scanModuleBlocks(lines);
  const draggedBlock = blockAtRange(blocks, dragged);
  if (!draggedBlock) return null;

  const isBlank = (line: string | undefined) => line !== undefined && line.trim() === '';
  const blockLines = lines.slice(draggedBlock.start, draggedBlock.end + 1);
  let removeStart = draggedBlock.start;
  let removeEnd = draggedBlock.end;
  if (isBlank(lines[removeEnd + 1]) && removeEnd + 2 < lines.length) removeEnd += 1;
  else if (removeStart > 0 && isBlank(lines[removeStart - 1])) removeStart -= 1;

  let targetLine = Math.max(0, Math.min(insertLine, lines.length));
  const frontmatterEnd = frontmatterClosingLine(lines);
  if (frontmatterEnd >= 0 && targetLine <= frontmatterEnd) targetLine = frontmatterEnd + 1;
  if (targetLine >= removeStart && targetLine <= removeEnd + 1) return { text: source, changed: false };

  const removedCount = removeEnd - removeStart + 1;
  const remaining = [...lines.slice(0, removeStart), ...lines.slice(removeEnd + 1)];
  let insertAt = targetLine > removeEnd ? targetLine - removedCount : targetLine;
  insertAt = Math.max(0, Math.min(insertAt, remaining.length));
  if (insertAt === remaining.length && remaining[remaining.length - 1] === '') insertAt -= 1;

  const insertLines: string[] = [];
  if (insertAt > 0 && !isBlank(remaining[insertAt - 1])) insertLines.push('');
  insertLines.push(...blockLines);
  if (insertAt < remaining.length && !isBlank(remaining[insertAt])) insertLines.push('');
  const text = [...remaining.slice(0, insertAt), ...insertLines, ...remaining.slice(insertAt)].join(eol);
  return { text, changed: text !== source };
}

export function insertModuleBlockAtLine(
  source: string,
  moduleId: string,
  insertLine: number
): ModuleBlockMoveResult | null {
  if (!Number.isInteger(insertLine)) return null;
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const lines = source.split(/\r?\n/);
  const isBlank = (line: string | undefined) => line !== undefined && line.trim() === '';
  const blockLines = ['```note-module', JSON.stringify({ id: moduleId }), '```'];
  let targetLine = Math.max(0, Math.min(insertLine, lines.length));
  const frontmatterEnd = frontmatterClosingLine(lines);
  if (frontmatterEnd >= 0 && targetLine <= frontmatterEnd) targetLine = frontmatterEnd + 1;
  let insertAt = targetLine;
  if (insertAt === lines.length && lines[lines.length - 1] === '') insertAt -= 1;
  const insertLines: string[] = [];
  if (insertAt > 0 && !isBlank(lines[insertAt - 1])) insertLines.push('');
  insertLines.push(...blockLines);
  if (insertAt < lines.length && !isBlank(lines[insertAt])) insertLines.push('');
  const text = [...lines.slice(0, insertAt), ...insertLines, ...lines.slice(insertAt)].join(eol);
  return { text, changed: text !== source };
}

function frontmatterClosingLine(lines: string[]): number {
  if (lines[0]?.trim() !== '---') return -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === '---') return i;
  }
  return -1;
}

export interface ViewSpec {
  html: string;
  css?: string;
  script?: string;
}

export interface ExternalDataAuth {
  type: 'header';
  name: string;
  secretRef: string;
  prefix?: string;
}

export interface ExternalDataSource {
  name: string;
  endpoint: string;
  method: 'GET' | 'POST';
  sends: string[];
  receives: string[];
  params?: Record<string, string>;
  auth?: ExternalDataAuth | null;
}

export interface ExternalDataDeclaration {
  purpose: string;
  sources: ExternalDataSource[];
  refresh?: { onOpen?: boolean; minIntervalSeconds?: number };
}

export interface ModuleDefinition {
  schemaVersion: 1;
  id: string;
  name: string;
  description?: string;
  view: ViewSpec;
  permissions?: ScriptPermission[];
  externalData: ExternalDataDeclaration | null;
  active: boolean;
}

// ---------------------------------------------------------------------------
// View markup validation and sanitization
// ---------------------------------------------------------------------------

const ALLOWED_HTML_TAGS = new Set([
  'div', 'span', 'p', 'section', 'article', 'header', 'footer', 'main', 'aside', 'nav',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'label', 'strong', 'em', 'b', 'i', 'u', 's', 'small', 'mark', 'code', 'pre', 'blockquote', 'kbd', 'sub', 'sup',
  'hr', 'br', 'figure', 'figcaption',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'colgroup', 'col',
  'input', 'select', 'option', 'optgroup', 'button', 'progress', 'meter', 'details', 'summary',
  'svg', 'g', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse',
  'text', 'tspan', 'defs', 'lineargradient', 'radialgradient', 'stop', 'title', 'desc'
]);
const VOID_HTML_TAGS = new Set(['input', 'br', 'hr', 'col']);
const DROP_CONTENT_TAGS = new Set(['script', 'style', 'iframe', 'object', 'embed', 'noscript', 'template', 'form', 'math', 'foreignobject', 'textarea', 'canvas', 'audio', 'video']);
const TAG_ATTRS: Record<string, Set<string>> = {
  input: new Set(['type', 'min', 'max', 'step', 'placeholder', 'value', 'checked', 'disabled', 'readonly', 'autocomplete', 'inputmode']),
  button: new Set(['type', 'disabled']),
  select: new Set(['multiple', 'disabled', 'size']),
  option: new Set(['value', 'selected', 'disabled', 'label']),
  optgroup: new Set(['label', 'disabled']),
  progress: new Set(['max', 'value']),
  meter: new Set(['min', 'max', 'low', 'high', 'optimum', 'value']),
  details: new Set(['open']),
  ol: new Set(['start', 'reversed', 'type']),
  li: new Set(['value']),
  td: new Set(['colspan', 'rowspan', 'scope', 'headers']),
  th: new Set(['colspan', 'rowspan', 'scope', 'headers']),
  svg: new Set(['viewbox', 'width', 'height', 'fill', 'stroke', 'stroke-width', 'preserveaspectratio', 'xmlns', 'role']),
  g: new Set(['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset', 'opacity', 'fill-opacity', 'stroke-opacity', 'transform', 'fill-rule', 'clip-rule', 'font-size', 'font-weight', 'font-family', 'text-anchor', 'dominant-baseline']),
  path: new Set(['d', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset', 'opacity', 'fill-opacity', 'stroke-opacity', 'transform', 'fill-rule', 'clip-rule', 'vector-effect']),
  circle: new Set(['cx', 'cy', 'r', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset', 'opacity', 'fill-opacity', 'stroke-opacity', 'transform', 'fill-rule', 'clip-rule']),
  ellipse: new Set(['cx', 'cy', 'rx', 'ry', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset', 'opacity', 'fill-opacity', 'stroke-opacity', 'transform', 'fill-rule', 'clip-rule']),
  rect: new Set(['x', 'y', 'width', 'height', 'rx', 'ry', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset', 'opacity', 'fill-opacity', 'stroke-opacity', 'transform', 'fill-rule', 'clip-rule']),
  line: new Set(['x1', 'y1', 'x2', 'y2', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset', 'opacity', 'stroke-opacity', 'transform']),
  polyline: new Set(['points', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset', 'opacity', 'fill-opacity', 'stroke-opacity', 'transform', 'fill-rule', 'clip-rule']),
  polygon: new Set(['points', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset', 'opacity', 'fill-opacity', 'stroke-opacity', 'transform', 'fill-rule', 'clip-rule']),
  text: new Set(['x', 'y', 'dx', 'dy', 'fill', 'stroke', 'stroke-width', 'opacity', 'fill-opacity', 'stroke-opacity', 'transform', 'text-anchor', 'dominant-baseline', 'font-size', 'font-weight', 'font-family', 'letter-spacing', 'textlength', 'lengthadjust']),
  tspan: new Set(['x', 'y', 'dx', 'dy', 'fill', 'stroke', 'stroke-width', 'opacity', 'fill-opacity', 'stroke-opacity', 'text-anchor', 'dominant-baseline', 'font-size', 'font-weight', 'font-family', 'letter-spacing']),
  lineargradient: new Set(['id', 'x1', 'y1', 'x2', 'y2', 'gradientunits', 'gradienttransform', 'spreadmethod']),
  radialgradient: new Set(['id', 'cx', 'cy', 'r', 'fx', 'fy', 'fr', 'gradientunits', 'gradienttransform', 'spreadmethod']),
  stop: new Set(['offset', 'stop-color', 'stop-opacity'])
};
const CANONICAL_ATTRS: Record<string, string> = {
  viewbox: 'viewBox',
  preserveaspectratio: 'preserveAspectRatio',
  gradientunits: 'gradientUnits',
  gradienttransform: 'gradientTransform',
  spreadmethod: 'spreadMethod',
  textlength: 'textLength',
  lengthadjust: 'lengthAdjust'
};

export function isSafeCss(css: string): boolean {
  if (typeof css !== 'string') return false;
  if (/@import\b/i.test(css)) return false;
  if (/\burl\s*\(/i.test(css)) return false;
  if (/expression\s*\(/i.test(css)) return false;
  if (/javascript\s*:/i.test(css)) return false;
  if (/position\s*:\s*fixed\b/i.test(css)) return false;
  if (/-moz-binding\b/i.test(css)) return false;
  if (/\bbehavior\s*:/i.test(css)) return false;
  return true;
}

function isSafeInlineStyle(style: string): boolean {
  return isSafeCss(style) && !/[<>]/.test(style);
}

function isSafeViewHtmlSource(html: string): boolean {
  if (/<\s*\/?\s*(?:script|style|iframe|object|embed|link|meta|base|form|img|video|audio|source|track|canvas|template|math|foreignobject|textarea)\b/i.test(html)) return false;
  if (/<\s*[a-z][^>]*\son[a-z]+\s*=/i.test(html)) return false;
  if (/(?:\s|<)(?:href|src|xlink:href|action|formaction|srcdoc)\s*=/i.test(html)) return false;
  if (/javascript\s*:/i.test(html)) return false;
  const styleAttr = /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  let match: RegExpExecArray | null;
  while ((match = styleAttr.exec(html)) !== null) {
    if (!isSafeInlineStyle(match[1] ?? match[2] ?? '')) return false;
  }
  return true;
}

function validateView(value: unknown): value is ViewSpec {
  if (!value || typeof value !== 'object') return false;
  const view = value as Partial<ViewSpec>;
  if (typeof view.html !== 'string' || view.html.trim().length === 0 || view.html.length > MAX_VIEW_HTML) return false;
  if (view.css !== undefined && (typeof view.css !== 'string' || view.css.length > MAX_VIEW_CSS || !isSafeCss(view.css))) return false;
  if (view.script !== undefined && (typeof view.script !== 'string' || view.script.trim().length === 0 || view.script.length > MAX_VIEW_SCRIPT)) return false;
  if (!isSafeViewHtmlSource(view.html)) return false;
  return sanitizeViewHtml(view.html).trim().length > 0;
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeText(value: string): string {
  return value.replace(/</g, '&lt;');
}

function decodeEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

function parseAttributes(raw: string): Array<{ name: string; value: string }> {
  const attrs: Array<{ name: string; value: string }> = [];
  let i = 0;
  while (i < raw.length) {
    while (i < raw.length && /\s/.test(raw[i])) i++;
    if (i >= raw.length) break;
    if (raw[i] === '/' || raw[i] === '>') { i++; continue; }
    const nameStart = i;
    while (i < raw.length && !/[\s=/>]/.test(raw[i])) i++;
    const name = raw.slice(nameStart, i);
    if (!name) { i++; continue; }
    while (i < raw.length && /\s/.test(raw[i])) i++;
    let value = '';
    if (raw[i] === '=') {
      i++;
      while (i < raw.length && /\s/.test(raw[i])) i++;
      if (raw[i] === '"' || raw[i] === "'") {
        const quote = raw[i++];
        const valueStart = i;
        while (i < raw.length && raw[i] !== quote) i++;
        value = raw.slice(valueStart, i);
        if (raw[i] === quote) i++;
      } else {
        const valueStart = i;
        while (i < raw.length && !/[\s>]/.test(raw[i])) i++;
        value = raw.slice(valueStart, i);
      }
    }
    attrs.push({ name, value: decodeEntities(value) });
  }
  return attrs;
}

function findTagEnd(html: string, start: number): number {
  let quote: string | null = null;
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (quote) { if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '>') return i;
  }
  return -1;
}

function sanitizeAttributes(tag: string, rawAttrs: Array<{ name: string; value: string }>, allowIds: boolean): string {
  const allowedTagAttrs = TAG_ATTRS[tag];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const attr of rawAttrs) {
    const rawName = attr.name.toLowerCase();
    if (!rawName || seen.has(rawName)) continue;
    if (rawName.startsWith('on')) continue;
    if (rawName === 'id' && allowIds) {
      if (!/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(attr.value)) continue;
      seen.add(rawName);
      out.push(`id="${escapeAttribute(attr.value)}"`);
      continue;
    }
    if (rawName === 'style') {
      if (!isSafeInlineStyle(attr.value)) continue;
      seen.add(rawName);
      out.push(`style="${escapeAttribute(attr.value)}"`);
      continue;
    }
    const allowed = rawName === 'class' || rawName === 'hidden' || rawName === 'title' || rawName === 'lang' || rawName === 'dir' || rawName === 'role' || rawName === 'tabindex' ||
      /^aria-[a-z0-9-]+$/.test(rawName) || /^data-[a-z0-9-]+$/.test(rawName) ||
      Boolean(allowedTagAttrs?.has(rawName));
    if (!allowed) continue;
    let value = attr.value;
    if (tag === 'input' && rawName === 'type') {
      value = value.toLowerCase();
      if (!['text', 'number', 'checkbox', 'radio', 'range'].includes(value)) continue;
    }
    if (tag === 'button' && rawName === 'type') {
      if (value.toLowerCase() !== 'button') continue;
      value = 'button';
    }
    if ((rawName === 'gradientunits' || rawName === 'gradienttransform') && /\burl\s*\(/i.test(value)) continue;
    seen.add(rawName);
    const canonical = CANONICAL_ATTRS[rawName] ?? rawName;
    out.push(`${canonical}="${escapeAttribute(value)}"`);
  }
  return out.length ? ` ${out.join(' ')}` : '';
}

function findDropTagEnd(html: string, name: string, from: number): number {
  const pattern = new RegExp(`</${name}\\s*>`, 'i');
  const rest = html.slice(from);
  const match = pattern.exec(rest);
  if (!match) return html.length;
  return from + match.index + match[0].length;
}

export function sanitizeViewHtml(html: string, options: { allowIds?: boolean } = {}): string {
  const allowIds = options.allowIds === true;
  const out: string[] = [];
  const stack: string[] = [];
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) { out.push(escapeText(html.slice(i))); break; }
    if (lt > i) out.push(escapeText(html.slice(i, lt)));
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end < 0 ? html.length : end + 3;
      continue;
    }
    if (html[lt + 1] === '!' || html[lt + 1] === '?') {
      const end = html.indexOf('>', lt);
      i = end < 0 ? html.length : end + 1;
      continue;
    }
    if (html[lt + 1] === '/') {
      const match = /^<\/\s*([a-zA-Z][a-zA-Z0-9:-]*)/.exec(html.slice(lt));
      if (!match) { out.push('&lt;'); i = lt + 1; continue; }
      const name = match[1].toLowerCase();
      const gt = html.indexOf('>', lt);
      i = gt < 0 ? html.length : gt + 1;
      if (!ALLOWED_HTML_TAGS.has(name) || VOID_HTML_TAGS.has(name)) continue;
      const index = stack.lastIndexOf(name);
      if (index >= 0) {
        while (stack.length > index) out.push(`</${stack.pop()}>`);
      }
      continue;
    }
    const openMatch = /^<([a-zA-Z][a-zA-Z0-9:-]*)/.exec(html.slice(lt));
    if (!openMatch) { out.push('&lt;'); i = lt + 1; continue; }
    const name = openMatch[1].toLowerCase();
    const nameEnd = lt + openMatch[0].length;
    if (DROP_CONTENT_TAGS.has(name)) { i = findDropTagEnd(html, name, nameEnd); continue; }
    const tagEnd = findTagEnd(html, nameEnd);
    if (tagEnd < 0) { out.push('&lt;'); i = lt + 1; continue; }
    const inner = html.slice(nameEnd, tagEnd);
    const selfClosing = /\/\s*$/.test(inner);
    const attrs = parseAttributes(inner.replace(/\/\s*$/, ''));
    i = tagEnd + 1;
    if (!ALLOWED_HTML_TAGS.has(name)) continue;
    const attrText = sanitizeAttributes(name, attrs, allowIds);
    if (selfClosing || VOID_HTML_TAGS.has(name)) {
      out.push(VOID_HTML_TAGS.has(name) ? `<${name}${attrText}>` : `<${name}${attrText} />`);
      continue;
    }
    out.push(`<${name}${attrText}>`);
    stack.push(name);
  }
  while (stack.length) out.push(`</${stack.pop()}>`);
  return out.join('');
}

function splitSelectorList(text: string): string[] {
  const parts: string[] = [];
  let current = '';
  let quote: string | null = null;
  let paren = 0;
  let bracket = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      current += ch;
      if (ch === '\\' && i + 1 < text.length) current += text[++i];
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; current += ch; continue; }
    if (ch === '(') paren++;
    else if (ch === ')') paren = Math.max(0, paren - 1);
    else if (ch === '[') bracket++;
    else if (ch === ']') bracket = Math.max(0, bracket - 1);
    if (ch === ',' && paren === 0 && bracket === 0) { parts.push(current); current = ''; continue; }
    current += ch;
  }
  if (current.trim()) parts.push(current);
  return parts;
}

function scopeSelector(selector: string, scopeSelectorName: string): string {
  const trimmed = selector.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('&')) return `${scopeSelectorName}${trimmed.slice(1)}`;
  const rootMatch = /^(?::root|html|body)(?=$|[\s>+~.#:[])/i.exec(trimmed);
  if (rootMatch) {
    const rest = trimmed.slice(rootMatch[0].length).trim();
    return rest ? `${scopeSelectorName} ${rest}` : scopeSelectorName;
  }
  return `${scopeSelectorName} ${trimmed}`;
}

function scopeCssRules(css: string, scopeSelectorName: string): string {
  let out = '';
  let i = 0;
  while (i < css.length) {
    while (i < css.length && /\s/.test(css[i])) i++;
    if (i >= css.length) break;
    if (css.startsWith('/*', i)) {
      const end = css.indexOf('*/', i + 2);
      i = end < 0 ? css.length : end + 2;
      continue;
    }
    let j = i;
    let quote: string | null = null;
    let paren = 0;
    let brace = -1;
    while (j < css.length) {
      const ch = css[j];
      if (quote) {
        if (ch === '\\') { j += 2; continue; }
        if (ch === quote) quote = null;
        j++;
        continue;
      }
      if (css.startsWith('/*', j)) {
        const end = css.indexOf('*/', j + 2);
        j = end < 0 ? css.length : end + 2;
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; j++; continue; }
      if (ch === '(') { paren++; j++; continue; }
      if (ch === ')') { paren = Math.max(0, paren - 1); j++; continue; }
      if (ch === '{' && paren === 0) { brace = j; break; }
      if (ch === ';' && paren === 0) { j++; break; }
      j++;
    }
    if (brace < 0) {
      if (j <= i) break;
      i = j;
      continue;
    }
    const prelude = css.slice(i, brace).trim();
    let depth = 1;
    let k = brace + 1;
    quote = null;
    while (k < css.length) {
      const ch = css[k];
      if (quote) {
        if (ch === '\\') { k += 2; continue; }
        if (ch === quote) quote = null;
        k++;
        continue;
      }
      if (css.startsWith('/*', k)) {
        const end = css.indexOf('*/', k + 2);
        k = end < 0 ? css.length : end + 2;
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; k++; continue; }
      if (ch === '{') depth++;
      else if (ch === '}') { depth--; if (depth === 0) break; }
      k++;
    }
    const blockContent = css.slice(brace + 1, Math.min(k, css.length));
    i = k + 1;
    if (!prelude) continue;
    if (prelude.startsWith('@')) {
      const atName = /^@([a-zA-Z-]+)/.exec(prelude)?.[1]?.toLowerCase() ?? '';
      if (['media', 'supports', 'container', 'layer'].includes(atName)) {
        out += `${prelude} {\n${scopeCssRules(blockContent, scopeSelectorName)}\n}\n`;
      } else if (atName === 'keyframes' || atName === '-webkit-keyframes') {
        out += `${prelude} {\n${blockContent}\n}\n`;
      }
    } else {
      const scoped = splitSelectorList(prelude).map(sel => scopeSelector(sel, scopeSelectorName)).filter(Boolean);
      if (scoped.length) out += `${scoped.join(',\n')} {\n${blockContent}\n}\n`;
    }
  }
  return out;
}

export function scopeCss(css: string, scopeSelectorName: string): string {
  const scoped = scopeCssRules(css, scopeSelectorName).trim();
  return scoped ? `${scoped}\n` : '';
}

// ---------------------------------------------------------------------------
// Network declaration helpers
// ---------------------------------------------------------------------------

export function interpolateParams(params: Record<string, string> | undefined, read: (property: string) => unknown): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, template] of Object.entries(params ?? {})) {
    result[key] = template.replace(/\{note\.([\p{L}\p{N}_-]+)\}/gu, (_, name: string) => {
      const value = read(name);
      if (value === null || value === undefined) return '';
      if (typeof value === 'string') return value;
      if (typeof value === 'number' || typeof value === 'boolean') return String(value);
      return JSON.stringify(value);
    });
  }
  return result;
}

export interface BuiltSourceRequest {
  method: 'GET' | 'POST';
  url: string;
  body?: string;
  headers: Record<string, string>;
}

export function buildSourceRequest(source: ExternalDataSource, params: Record<string, string>): BuiltSourceRequest {
  const headers: Record<string, string> = {};
  if (source.method === 'GET') {
    const url = new URL(source.endpoint);
    for (const [key, value] of Object.entries(params)) url.searchParams.append(key, value);
    return { method: 'GET', url: url.toString(), headers };
  }
  headers['Content-Type'] = 'application/json';
  return { method: 'POST', url: source.endpoint, body: JSON.stringify(params), headers };
}

export function extractResponseField(payload: unknown, path: string): unknown {
  let current: unknown = payload;
  for (const segment of path.split('.')) {
    if (Array.isArray(current)) {
      if (!/^\d+$/.test(segment)) return undefined;
      current = current[Number(segment)];
    } else if (current && typeof current === 'object') {
      if (!Object.prototype.hasOwnProperty.call(current, segment)) return undefined;
      current = (current as Record<string, unknown>)[segment];
    } else {
      return undefined;
    }
    if (current === undefined) return undefined;
  }
  return current;
}

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    if (value.charCodeAt(index) <= 0x1f) return true;
  }
  return false;
}

function validateAuth(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (!value || typeof value !== 'object') return false;
  const auth = value as Partial<ExternalDataAuth>;
  return auth.type === 'header' &&
    typeof auth.name === 'string' && /^[A-Za-z][A-Za-z0-9-]{0,39}$/.test(auth.name) && !RESERVED_HEADER_NAMES.has(auth.name.toLowerCase()) &&
    typeof auth.secretRef === 'string' && /^[a-z0-9-]{1,64}$/.test(auth.secretRef) &&
    (auth.prefix === undefined || (typeof auth.prefix === 'string' && auth.prefix.length <= 20 && !hasControlCharacters(auth.prefix)));
}

function validateSource(value: unknown): value is ExternalDataSource {
  if (!value || typeof value !== 'object') return false;
  const source = value as Partial<ExternalDataSource>;
  if (typeof source.name !== 'string' || source.name.length === 0 || source.name.length > 80 || hasControlCharacters(source.name) || source.name.includes(':')) return false;
  if (typeof source.endpoint !== 'string') return false;
  let url: URL;
  try { url = new URL(source.endpoint); } catch { return false; }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return false;
  if (source.method !== 'GET' && source.method !== 'POST') return false;
  if (!Array.isArray(source.sends) || source.sends.length > 10 || !source.sends.every(item => typeof item === 'string' && isValidPropertyName(item))) return false;
  if (!Array.isArray(source.receives) || source.receives.length === 0 || source.receives.length > 20 || !source.receives.every(item => typeof item === 'string' && /^[A-Za-z0-9_$-]+(?:\.[A-Za-z0-9_$-]+)*$/.test(item))) return false;
  if (!validateAuth(source.auth)) return false;
  const params = source.params;
  if (params !== undefined) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) return false;
    const entries = Object.entries(params);
    if (entries.length > 10) return false;
    const referenced = new Set<string>();
    for (const [key, template] of entries) {
      if (!/^[A-Za-z0-9_.-]{1,64}$/.test(key) || typeof template !== 'string' || template.length > MAX_PARAM_VALUE) return false;
      const placeholderPattern = /\{note\.([\p{L}\p{N}_-]+)\}/gu;
      let match: RegExpExecArray | null;
      while ((match = placeholderPattern.exec(template)) !== null) {
        if (!source.sends.includes(match[1])) return false;
        referenced.add(match[1]);
      }
    }
    if (!source.sends.every(name => referenced.has(name))) return false;
  } else if (source.sends.length > 0) {
    return false;
  }
  return true;
}

function validateExternalData(value: unknown): value is ExternalDataDeclaration {
  if (!value || typeof value !== 'object') return false;
  const data = value as Partial<ExternalDataDeclaration>;
  if (typeof data.purpose !== 'string' || data.purpose.trim().length === 0 || data.purpose.length > 240) return false;
  if (!Array.isArray(data.sources) || data.sources.length === 0 || data.sources.length > 5 || !data.sources.every(validateSource)) return false;
  const names = new Set(data.sources.map(source => source.name));
  if (names.size !== data.sources.length) return false;
  if (data.refresh !== undefined) {
    if (!data.refresh || typeof data.refresh !== 'object') return false;
    if (data.refresh.onOpen !== undefined && typeof data.refresh.onOpen !== 'boolean') return false;
    if (data.refresh.minIntervalSeconds !== undefined && (!Number.isInteger(data.refresh.minIntervalSeconds) || data.refresh.minIntervalSeconds < 30 || data.refresh.minIntervalSeconds > 86400)) return false;
  }
  return true;
}

function validatePermissions(value: unknown, hasScript: boolean): value is ScriptPermission[] | undefined {
  if (value === undefined) return true;
  if (!hasScript || !Array.isArray(value) || value.length > SCRIPT_PERMISSIONS.size) return false;
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== 'string' || !SCRIPT_PERMISSIONS.has(item) || seen.has(item)) return false;
    seen.add(item);
  }
  return true;
}

export function validateModule(value: unknown): value is ModuleDefinition {
  if (!value || typeof value !== 'object') return false;
  const m = value as Partial<ModuleDefinition> & Record<string, unknown>;
  if ('habits' in m || 'propertyPath' in m || 'components' in m) return false;
  const externalValid = m.externalData === null || validateExternalData(m.externalData);
  const viewValid = validateView(m.view);
  const hasScript = Boolean(m.view && typeof m.view === 'object' && typeof (m.view as Partial<ViewSpec>).script === 'string');
  return m.schemaVersion === 1 && typeof m.id === 'string' && /^[a-z0-9-]{1,64}$/.test(m.id) &&
    typeof m.name === 'string' && m.name.length <= 80 && (m.description === undefined || (typeof m.description === 'string' && m.description.length <= 240)) &&
    viewValid && validatePermissions(m.permissions, hasScript) && externalValid && typeof m.active === 'boolean';
}

export function duplicateModule(module: ModuleDefinition, id: string): ModuleDefinition {
  return {
    ...module,
    id,
    name: `${module.name} (copy)`,
    view: { ...module.view },
    permissions: module.permissions ? [...module.permissions] : undefined,
    externalData: module.externalData ? structuredClone(module.externalData) : null,
    active: true
  };
}

export interface AIProvider {
  generateModule(request: string): Promise<unknown>;
}
