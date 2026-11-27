'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  parseConfigFile,
  stripJsonc,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildInventoryCsv,
  buildInventoryMarkdown,
} = require('../src/tslintview');
const { TslintViewModel } = require('../src/view');
const { editorHtml, csp } = require('../src/html');

const tsPath = path.join(__dirname, '..', 'samples', 'tsconfig.json');
const esPath = path.join(__dirname, '..', 'samples', '.eslintrc.json');
const tsText = fs.readFileSync(tsPath, 'utf8');
const esText = fs.readFileSync(esPath, 'utf8');

test('stripJsonc handles line comments, block comments and trailing commas', () => {
  const raw = '{\n // comment\n "a": 1, /* block */\n "b": [1, 2,],\n}\n';
  const obj = JSON.parse(stripJsonc(raw));
  assert.deepEqual(obj, { a: 1, b: [1, 2] });
});

test('parseConfigFile parses tsconfig.json with scorecard and static findings', () => {
  const p = parseConfigFile(tsText, 'tsconfig.json');
  assert.equal(p.configKind, 'tsconfig');
  assert.equal(p.stats.extendsCount, 1);
  assert.equal(p.stats.pathsCount, 2);
  assert.ok(p.strictnessScore > 0 && p.strictnessScore < 100);

  const rules = new Set(p.findings.map((f) => f.rule));
  assert.ok(rules.has('ts-module-resolution-conflict'), 'should flag NodeNext + node conflict');
  assert.ok(rules.has('ts-allowjs-without-checkjs'), 'should flag allowJs without checkJs');
  assert.ok(rules.has('ts-strict-null-checks-disabled'), 'should flag strictNullChecks: false');
  assert.ok(rules.has('ts-broad-exclude'), 'should flag src/** exclude');
});

test('parseConfigFile parses .eslintrc.json with disabled security/type rules and missing root', () => {
  const p = parseConfigFile(esText, '.eslintrc.json');
  assert.equal(p.configKind, 'eslint');
  assert.equal(p.stats.ruleCount, 4);
  assert.equal(p.stats.pluginsCount, 1);

  const rules = new Set(p.findings.map((f) => f.rule));
  assert.ok(rules.has('eslint-security-rule-disabled'), 'should flag no-eval off');
  assert.ok(rules.has('eslint-type-rule-disabled'), 'should flag no-explicit-any off');
  assert.ok(rules.has('eslint-missing-root'), 'should flag missing root: true');
});

test('TslintViewModel filters by kind, findings and search text', () => {
  const p = parseConfigFile(tsText, 'tsconfig.json');
  const vm = new TslintViewModel(p, 'tsconfig.json', tsText.length);
  assert.equal(vm.totalCount(), p.rows.length);
  assert.ok(vm.setFilter({ kind: 'findings' }) >= 3);
  assert.ok(vm.setFilter({ kind: 'paths' }) >= 2);
  assert.ok(vm.setFilter({ text: 'nodenext' }) >= 1);
  const d = vm.detail(1);
  assert.ok(d && d.name && Array.isArray(d.attrs));
});

test('buildAuditMarkdown, buildDiffMarkdown, buildInventoryMarkdown and buildInventoryCsv produce valid output', () => {
  const pTs = parseConfigFile(tsText, 'tsconfig.json');
  const pCleanTs = parseConfigFile(JSON.stringify({
    compilerOptions: {
      target: 'ES2022',
      module: 'NodeNext',
      moduleResolution: 'NodeNext',
      strict: true,
      skipLibCheck: true,
      isolatedModules: true,
    },
  }), 'tsconfig.strict.json');

  const audit = buildAuditMarkdown([{ fileName: 'tsconfig.json', parsed: pTs }]);
  assert.ok(audit.includes('# TypeScript & ESLint Strictness & Migration Audit'));
  assert.ok(audit.includes('ts-module-resolution-conflict'));

  const diff = buildDiffMarkdown('tsconfig.json', pTs, 'tsconfig.strict.json', pCleanTs);
  assert.ok(diff.includes('Changed `compilerOptions.moduleResolution`'));
  assert.ok(diff.includes('Removed `compilerOptions.allowJs`'));

  const md = buildInventoryMarkdown(pTs, 'tsconfig.json');
  assert.ok(md.includes('# Config Inventory: tsconfig.json'));
  const csv = buildInventoryCsv(pTs);
  assert.ok(csv.startsWith('Kind,Name,ValueOrSeverity,Badge,Status,Line\n'));
});

test('editorHtml enforces strict CSP with nonce', () => {
  const c = csp('vscode-webview:', 'xyz789');
  assert.ok(c.includes("default-src 'none'"));
  assert.ok(c.includes("script-src 'nonce-xyz789'"));
  const html = editorHtml({ cspSource: 'vscode-webview:', script: 'v.js', styleUri: 'v.css', title: 'tsconfig.json', nonce: 'xyz789' });
  assert.ok(html.includes('nonce="xyz789"'));
  assert.ok(html.includes('zovoTslintview.getPro'));
});
