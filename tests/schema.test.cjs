const test = require('node:test');
const assert = require('node:assert/strict');
const {
  validateModule, duplicateModule, parseModuleFile, serializeModule, moduleFilePath, isModuleFilePath,
  MODULE_FOLDER, countModuleBlocks, removeModuleBlocks, moveModuleBlock, moveModuleBlockToLine,
  sanitizeViewHtml, scopeCss, isSafeCss, buildSourceRequest, interpolateParams, extractResponseField, isValidPropertyName
} = require('../work/schema.cjs');

const viewModule = {
  schemaVersion: 1,
  id: 'reading-view',
  name: 'Reading',
  description: 'Track pages read.',
  view: {
    html: '<div class="card"><p><span data-bind="pages_read">0</span> / 30</p><progress data-bind="pages_read" max="30"></progress><button type="button" data-action="increment" data-target="pages_read" data-step="1">+1</button></div>',
    css: '.card { border: 1px solid var(--background-modifier-border); padding: 12px; }'
  },
  active: true,
  externalData: null
};

test('accepts a well formed view module', () => assert.equal(validateModule(viewModule), true));
test('rejects unknown schema versions', () => assert.equal(validateModule({ ...viewModule, schemaVersion: 2 }), false));
test('rejects legacy habit modules and the removed components schema', () => {
  assert.equal(validateModule({ schemaVersion: 1, id: 'habit-1', name: 'Daily', habits: ['Read'], propertyPath: 'habits', active: true, externalData: null }), false);
  assert.equal(validateModule({ schemaVersion: 1, id: 'mixed-1', name: 'Mixed', habits: ['Read'], propertyPath: 'habits', view: viewModule.view, active: true, externalData: null }), false);
  assert.equal(validateModule({ ...viewModule, propertyPath: 'pages_read' }), false);
  assert.equal(validateModule({ schemaVersion: 1, id: 'legacy-components', name: 'Legacy', active: true, externalData: null, components: [{ type: 'text', text: 'Hello' }] }), false);
  assert.equal(validateModule({ ...viewModule, view: undefined }), false);
});
test('isValidPropertyName accepts unicode and rejects punctuation', () => {
  assert.equal(isValidPropertyName('阅读_页数-1'), true);
  assert.equal(isValidPropertyName('a.b'), false);
  assert.equal(isValidPropertyName('a;alert(1)'), false);
});
test('duplicates a module with a new id and independent view and declarations', () => {
  const copy = duplicateModule(viewModule, 'reading-view-copy');
  assert.equal(copy.id, 'reading-view-copy');
  assert.equal(copy.name, 'Reading (copy)');
  assert.notEqual(copy.view, viewModule.view);
  assert.equal(copy.view.html, viewModule.view.html);
  assert.equal(copy.active, true);
});
test('accepts a declarative view module with sanitized HTML and scoped CSS', () => {
  assert.equal(validateModule(viewModule), true);
});
test('rejects unsafe view HTML', () => {
  assert.equal(validateModule({ ...viewModule, view: { html: '<div><script>alert(1)</script></div>' } }), false);
  assert.equal(validateModule({ ...viewModule, view: { html: '<button onclick="alert(1)">x</button>' } }), false);
  assert.equal(validateModule({ ...viewModule, view: { html: '<img src="https://example.com/a.png">' } }), false);
  assert.equal(validateModule({ ...viewModule, view: { html: '<div style="background:url(https://example.com/a.png)">x</div>' } }), false);
  assert.equal(validateModule({ ...viewModule, view: { html: '<a href="https://example.com">x</a>' } }), false);
});
test('rejects unsafe CSS', () => {
  assert.equal(isSafeCss('.card { border: 1px solid var(--background-modifier-border); }'), true);
  assert.equal(isSafeCss('@import "https://example.com/x.css";'), false);
  assert.equal(isSafeCss('.x { background: url(https://example.com/a.png); }'), false);
  assert.equal(isSafeCss('.x { position: fixed; top: 0; }'), false);
  assert.equal(isSafeCss('.x { width: expression(alert(1)); }'), false);
  assert.equal(validateModule({ ...viewModule, view: { ...viewModule.view, css: '.x { background: url(https://example.com/a.png); }' } }), false);
});
test('accepts scripted modules with declared permissions and validates script limits', () => {
  const scripted = {
    ...viewModule,
    view: { ...viewModule.view, script: 'document.body.dataset.ready = "1";' },
    permissions: ['note.read', 'note.write', 'storage']
  };
  assert.equal(validateModule(scripted), true);
  assert.equal(validateModule({ ...scripted, permissions: undefined }), true);
  assert.equal(validateModule({ ...scripted, permissions: [] }), true);
  assert.equal(validateModule({ ...viewModule, permissions: ['note.read'] }), false);
  assert.equal(validateModule({ ...scripted, permissions: ['note.read', 'note.read'] }), false);
  assert.equal(validateModule({ ...scripted, permissions: ['admin'] }), false);
  assert.equal(validateModule({ ...scripted, permissions: ['note.read', 'note.write', 'storage', 'note.read'] }), false);
  assert.equal(validateModule({ ...scripted, view: { ...scripted.view, script: '   ' } }), false);
  assert.equal(validateModule({ ...scripted, view: { ...scripted.view, script: 'x'.repeat(30001) } }), false);
  const copy = duplicateModule(scripted, 'scripted-copy');
  assert.notEqual(copy.permissions, scripted.permissions);
  assert.deepEqual(copy.permissions, scripted.permissions);
  assert.equal(copy.view.script, scripted.view.script);
  assert.notEqual(copy.view, scripted.view);
});
test('sanitizes view HTML with an allowlist', () => {
  const dirty = '<div class="card" onclick="x()" id="evil"><script>alert(1)</script><img src="https://example.com/a.png" alt="x"><span data-bind="pages_read" style="color: red">2 &lt; 3</span><input type="number" min="0" value="2" onchange="x()"><svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"></circle><foreignObject><div>x</div></foreignObject></svg><a href="javascript:alert(1)">link</a></div>';
  const clean = sanitizeViewHtml(dirty);
  assert.equal(clean.includes('<script'), false);
  assert.equal(clean.includes('alert(1)'), false);
  assert.equal(clean.includes('onclick'), false);
  assert.equal(clean.includes('onchange'), false);
  assert.equal(clean.includes('id="evil"'), false);
  assert.equal(clean.includes('<img'), false);
  assert.equal(clean.includes('<a'), false);
  assert.equal(clean.includes('foreignObject'), false);
  assert.ok(clean.includes('<span data-bind="pages_read" style="color: red">2 &lt; 3</span>'));
  assert.ok(clean.includes('<input type="number" min="0" value="2">'));
  assert.ok(clean.includes('<svg viewBox="0 0 10 10">'));
  assert.ok(clean.includes('<circle cx="5" cy="5" r="4"></circle>'));
  assert.equal(sanitizeViewHtml('<div><b>open'), '<div><b>open</b></div>');
  assert.equal(sanitizeViewHtml('<style>.x{color:red}</style><p>ok</p>'), '<p>ok</p>');
});
test('scopes CSS selectors to the instance and preserves keyframes', () => {
  const css = '.card, p.note { color: var(--text-normal); }\n@media (min-width: 600px) { .grid { display: grid; } }\n:root { --accent: red; }\n@keyframes pop { from { opacity: 0; } to { opacity: 1; } }';
  const scoped = scopeCss(css, '.scope-a');
  assert.ok(scoped.includes('.scope-a .card,\n.scope-a p.note {'));
  assert.ok(scoped.includes('@media (min-width: 600px) {\n.scope-a .grid {'));
  assert.ok(scoped.includes('.scope-a {\n --accent: red;'));
  assert.ok(scoped.includes('@keyframes pop {'));
  assert.equal(scoped.includes('\n.card,'), false);
});
test('requires external data sources to be declared with HTTPS endpoints and data flow', () => {
  const weather = {
    purpose: 'Get weather',
    sources: [{
      name: 'Weather', endpoint: 'https://example.com/api', method: 'GET',
      sends: ['city'], receives: ['temperature'], params: { city: '{note.city}' }, auth: null
    }]
  };
  assert.equal(validateModule({ ...viewModule, externalData: weather }), true);
  const withHttp = { ...weather, sources: [{ ...weather.sources[0], endpoint: 'http://example.com/api' }] };
  assert.equal(validateModule({ ...viewModule, externalData: withHttp }), false);
  const undeclaredSend = { ...weather, sources: [{ ...weather.sources[0], params: { city: '{note.town}' } }] };
  assert.equal(validateModule({ ...viewModule, externalData: undeclaredSend }), false);
  const unusedSend = { ...weather, sources: [{ ...weather.sources[0], sends: ['city', 'country'], params: { city: '{note.city}' } }] };
  assert.equal(validateModule({ ...viewModule, externalData: unusedSend }), false);
  const noParams = { ...weather, sources: [{ ...weather.sources[0], params: undefined }] };
  assert.equal(validateModule({ ...viewModule, externalData: noParams }), false);
  const staticParams = { ...weather, sources: [{ ...weather.sources[0], sends: [], params: { latitude: '31.2', longitude: '121.5' } }] };
  assert.equal(validateModule({ ...viewModule, externalData: staticParams }), true);
  const withAuth = { ...weather, sources: [{ ...weather.sources[0], auth: { type: 'header', name: 'Authorization', secretRef: 'weather-key', prefix: 'Bearer ' } }] };
  assert.equal(validateModule({ ...viewModule, externalData: withAuth }), true);
  const badAuth = { ...weather, sources: [{ ...weather.sources[0], auth: { type: 'header', name: 'Cookie', secretRef: 'weather-key' } }] };
  assert.equal(validateModule({ ...viewModule, externalData: badAuth }), false);
  const badInterval = { ...weather, refresh: { minIntervalSeconds: 5 } };
  assert.equal(validateModule({ ...viewModule, externalData: badInterval }), false);
  const goodInterval = { ...weather, refresh: { onOpen: true, minIntervalSeconds: 300 } };
  assert.equal(validateModule({ ...viewModule, externalData: goodInterval }), true);
});
test('interpolates params, builds requests and extracts declared response fields', () => {
  const source = {
    name: 'Weather', endpoint: 'https://api.example.com/v1/forecast', method: 'GET',
    sends: ['city'], receives: ['current.temperature_2m'], params: { city: '{note.city}', units: 'metric' }, auth: null
  };
  const params = interpolateParams(source.params, name => name === 'city' ? 'Shanghai' : undefined);
  assert.deepEqual(params, { city: 'Shanghai', units: 'metric' });
  const request = buildSourceRequest(source, params);
  assert.equal(request.method, 'GET');
  assert.equal(request.url, 'https://api.example.com/v1/forecast?city=Shanghai&units=metric');
  assert.equal(request.body, undefined);
  const post = buildSourceRequest({ ...source, method: 'POST' }, params);
  assert.equal(post.method, 'POST');
  assert.equal(post.url, 'https://api.example.com/v1/forecast');
  assert.equal(post.body, JSON.stringify(params));
  assert.equal(post.headers['Content-Type'], 'application/json');
  const payload = { current: { temperature_2m: 21.5, other: 'hidden' }, list: [{ v: 1 }] };
  assert.equal(extractResponseField(payload, 'current.temperature_2m'), 21.5);
  assert.equal(extractResponseField(payload, 'list.0.v'), 1);
  assert.equal(extractResponseField(payload, 'missing.path'), undefined);
});
test('builds module file paths in the auto-loaded folder', () => {
  assert.equal(MODULE_FOLDER, '.note-modules');
  assert.equal(moduleFilePath('reading-1'), '.note-modules/reading-1.json');
  assert.equal(isModuleFilePath('.note-modules/reading-1.json'), true);
  assert.equal(isModuleFilePath('.note-modules/nested/reading-1.json'), false);
  assert.equal(isModuleFilePath('agent-generated-module.json'), false);
});
test('parses module files and rejects invalid JSON or schema', () => {
  const text = serializeModule(viewModule);
  assert.deepEqual(parseModuleFile(text), viewModule);
  assert.equal(parseModuleFile('{'), null);
  assert.equal(parseModuleFile(JSON.stringify({ ...viewModule, schemaVersion: 2 })), null);
  assert.equal(parseModuleFile(JSON.stringify({ ...viewModule, view: { html: '<script>alert(1)</script>' } })), null);
});
test('counts and removes only matching module instance blocks', () => {
  const source = [
    '# Note', '',
    '```note-module', JSON.stringify({ id: 'target' }), '```', '',
    'Keep this paragraph.', '',
    '```note-module', JSON.stringify({ id: 'other' }), '```', '',
    '```note-module', JSON.stringify({ id: 'target' }), '```', ''
  ].join('\r\n');
  assert.equal(countModuleBlocks(source, 'target'), 2);
  assert.equal(countModuleBlocks(source, 'missing'), 0);
  const result = removeModuleBlocks(source, 'target');
  assert.equal(result.removed, 2);
  assert.ok(result.text.includes('# Note'));
  assert.ok(result.text.includes('Keep this paragraph.'));
  assert.ok(result.text.includes('"id":"other"'));
  assert.equal(countModuleBlocks(result.text, 'target'), 0);
  assert.equal(countModuleBlocks(result.text, 'other'), 1);
  assert.equal(removeModuleBlocks(result.text, 'target').removed, 0);
});

test('moves a module block before or after another block and preserves spacing', () => {
  const block = id => ['```note-module', JSON.stringify({ id }), '```'];
  const source = ['Intro', '', ...block('a'), '', 'Middle', '', ...block('b'), '', 'Outro', ''].join('\n');
  const a = { lineStart: 2, lineEnd: 4 };
  const b = { lineStart: 8, lineEnd: 10 };

  const bBeforeA = moveModuleBlock(source, b, a, true);
  assert.ok(bBeforeA?.changed);
  assert.equal(bBeforeA.text, ['Intro', '', ...block('b'), '', ...block('a'), '', 'Middle', '', 'Outro', ''].join('\n'));

  const aAfterB = moveModuleBlock(source, a, b, false);
  assert.ok(aAfterB?.changed);
  assert.equal(aAfterB.text, ['Intro', '', 'Middle', '', ...block('b'), '', ...block('a'), '', 'Outro', ''].join('\n'));

  assert.equal(moveModuleBlock(source, a, a, true), null);
  assert.equal(moveModuleBlock(source, null, a, true), null);
  assert.equal(moveModuleBlock(source, { lineStart: 0, lineEnd: 0 }, b, true), null);

  const adjacent = ['', ...block('a'), '', ...block('b'), ''].join('\n');
  const adjacentA = { lineStart: 1, lineEnd: 3 };
  const adjacentB = { lineStart: 5, lineEnd: 7 };
  const unchanged = moveModuleBlock(adjacent, adjacentB, adjacentA, false);
  assert.ok(unchanged);
  assert.equal(unchanged.changed, false);

  const crlf = source.replace(/\n/g, '\r\n');
  const crlfResult = moveModuleBlock(crlf, b, a, true);
  assert.ok(crlfResult?.changed);
  assert.ok(crlfResult.text.includes('\r\n'));
  assert.equal(/(^|[^\r])\n/.test(crlfResult.text), false);
});

test('moves a module block to an arbitrary line between note text', () => {
  const block = id => ['```note-module', JSON.stringify({ id }), '```'];
  const source = [
    '---', 'weather_place: 北京', '---', '',
    'L1', '', 'L2', '',
    ...block('weather'), '',
    'After', ''
  ].join('\n');
  const weather = { lineStart: 8, lineEnd: 10 };

  const between = moveModuleBlockToLine(source, weather, 5);
  assert.ok(between?.changed);
  assert.equal(between.text, [
    '---', 'weather_place: 北京', '---', '',
    'L1', '',
    ...block('weather'), '',
    'L2', '',
    'After', ''
  ].join('\n'));

  const beforeL2 = moveModuleBlockToLine(source, weather, 6);
  assert.ok(beforeL2?.changed);
  assert.equal(beforeL2.text, between.text);

  const toEnd = moveModuleBlockToLine(source, weather, 14);
  assert.ok(toEnd?.changed);
  assert.equal(toEnd.text, [
    '---', 'weather_place: 北京', '---', '',
    'L1', '', 'L2', '',
    'After', '',
    ...block('weather'), ''
  ].join('\n'));

  const ownLine = moveModuleBlockToLine(source, weather, 9);
  assert.ok(ownLine);
  assert.equal(ownLine.changed, false);

  const crlf = source.replace(/\n/g, '\r\n');
  const crlfResult = moveModuleBlockToLine(crlf, weather, 5);
  assert.ok(crlfResult?.changed);
  assert.ok(crlfResult.text.includes('\r\n'));
  assert.equal(/(^|[^\r])\n/.test(crlfResult.text), false);

  const frontmatter = ['---', 'title: Test', '---', '', 'L1', '', ...block('a'), '', 'End', ''].join('\n');
  const afterFrontmatter = moveModuleBlockToLine(frontmatter, { lineStart: 6, lineEnd: 8 }, 0);
  assert.ok(afterFrontmatter?.changed);
  assert.equal(afterFrontmatter.text, ['---', 'title: Test', '---', '', ...block('a'), '', 'L1', '', 'End', ''].join('\n'));

  assert.equal(moveModuleBlockToLine(source, null, 5), null);
  assert.equal(moveModuleBlockToLine(source, weather, 1.5), null);
});
