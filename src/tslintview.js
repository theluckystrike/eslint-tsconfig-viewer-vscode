'use strict';
// Offline JSONC parser, strictness scorecard and static analyzer for tsconfig.json, tsconfig.*.json,
// jsconfig.json, .eslintrc.json and .eslintrc files. Pure JavaScript, zero tsc/eslint or cloud calls.

const SECURITY_RULES = new Set([
  'no-eval',
  'no-implied-eval',
  'no-new-func',
  'no-script-url',
  'security/detect-eval-with-expression',
  'security/detect-non-literal-fs-filename',
  'security/detect-child-process',
  'react/no-danger',
]);

const TYPE_SAFETY_RULES = new Set([
  '@typescript-eslint/no-explicit-any',
  '@typescript-eslint/no-unsafe-assignment',
  '@typescript-eslint/no-unsafe-call',
  '@typescript-eslint/no-unsafe-member-access',
  '@typescript-eslint/no-floating-promises',
  '@typescript-eslint/ban-ts-comment',
  'no-undef',
]);

const STRICTNESS_FLAGS = [
  { key: 'strict', label: 'strict', recommended: true, weight: 25, desc: 'Enables all strict type-checking options' },
  { key: 'noImplicitAny', label: 'noImplicitAny', recommended: true, weight: 15, desc: 'Disallow expressions with an implied any type' },
  { key: 'strictNullChecks', label: 'strictNullChecks', recommended: true, weight: 15, desc: 'Include null and undefined in type checking' },
  { key: 'strictFunctionTypes', label: 'strictFunctionTypes', recommended: true, weight: 10, desc: 'Check function parameter contravariance' },
  { key: 'noUncheckedIndexedAccess', label: 'noUncheckedIndexedAccess', recommended: true, weight: 10, desc: 'Add undefined to index signature results' },
  { key: 'isolatedModules', label: 'isolatedModules', recommended: true, weight: 10, desc: 'Ensure each file can be safely transpiled in isolation' },
  { key: 'skipLibCheck', label: 'skipLibCheck', recommended: true, weight: 5, desc: 'Skip type checking of declaration files for faster builds' },
  { key: 'forceConsistentCasingInFileNames', label: 'forceConsistentCasingInFileNames', recommended: true, weight: 5, desc: 'Disallow inconsistently cased imports' },
  { key: 'esModuleInterop', label: 'esModuleInterop', recommended: true, weight: 5, desc: 'Emit interop helpers for CommonJS imports' },
];

const BROAD_EXCLUDE_PATTERNS = new Set(['*', '**', './*', './**', 'src', 'src/*', 'src/**', '.']);

/** Strip // and /* *\/ comments and trailing commas from JSONC while keeping line numbers intact. */
function stripJsonc(input) {
  let out = '';
  let i = 0;
  let inStr = false;
  let esc = false;
  const n = input.length;

  while (i < n) {
    const ch = input[i];
    if (inStr) {
      out += ch;
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '/' && input[i + 1] === '/') {
      i += 2;
      while (i < n && input[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && input[i + 1] === '*') {
      i += 2;
      while (i < n && !(input[i] === '*' && input[i + 1] === '/')) {
        if (input[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }

  // Remove trailing commas before } or ] outside strings
  let cleaned = '';
  inStr = false;
  esc = false;
  for (let j = 0; j < out.length; j += 1) {
    const ch = out[j];
    if (inStr) {
      cleaned += ch;
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      cleaned += ch;
      continue;
    }
    if (ch === ',') {
      let k = j + 1;
      while (k < out.length && /\s/.test(out[k])) k += 1;
      if (out[k] === '}' || out[k] === ']') continue;
    }
    cleaned += ch;
  }
  return cleaned;
}

function findKeyLine(lines, key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`"${escaped}"\\s*:`);
  for (let i = 0; i < lines.length; i += 1) {
    if (re.test(lines[i])) return i + 1;
  }
  return 1;
}

function normalizeRuleSeverity(val) {
  const raw = Array.isArray(val) ? val[0] : val;
  if (raw === 2 || raw === 'error') return 'error';
  if (raw === 1 || raw === 'warn') return 'warn';
  if (raw === 0 || raw === 'off') return 'off';
  return String(raw == null ? 'unknown' : raw);
}

function detectConfigKind(fileName, obj) {
  const base = String(fileName || '').toLowerCase();
  if (base.includes('eslintrc')) return 'eslint';
  if (base.includes('tsconfig') || base.includes('jsconfig')) return 'tsconfig';
  if (obj && (obj.rules || obj.plugins || obj.parserOptions || obj.overrides)) return 'eslint';
  return 'tsconfig';
}

function parseConfigFile(input, fileName = 'tsconfig.json') {
  const text = Buffer.isBuffer(input) ? input.toString('utf8') : String(input || '');
  const clean = text.replace(/^\uFEFF/, '');
  const lines = clean.split(/\r?\n/);

  let data;
  try {
    data = JSON.parse(stripJsonc(clean));
  } catch (e) {
    throw new Error(`Invalid JSON/JSONC in ${fileName}: ${e.message}`);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(`${fileName} must contain a top-level JSON object.`);
  }

  const kind = detectConfigKind(fileName, data);
  const findings = [];
  const rows = [];
  const scorecard = [];
  let rowIndex = 0;

  const extendsList = Array.isArray(data.extends)
    ? data.extends.map(String)
    : (typeof data.extends === 'string' ? [data.extends] : []);

  const addRow = (row) => {
    rowIndex += 1;
    rows.push({ index: rowIndex, ...row });
  };

  if (kind === 'tsconfig') {
    const co = (data.compilerOptions && typeof data.compilerOptions === 'object') ? data.compilerOptions : {};
    const pathsObj = (co.paths && typeof co.paths === 'object') ? co.paths : {};
    const includeList = Array.isArray(data.include) ? data.include.map(String) : [];
    const excludeList = Array.isArray(data.exclude) ? data.exclude.map(String) : [];
    const refsList = Array.isArray(data.references) ? data.references : [];

    // Strictness scorecard
    let earnedWeight = 0;
    let totalWeight = 0;
    const strictOn = co.strict === true;
    for (const fl of STRICTNESS_FLAGS) {
      totalWeight += fl.weight;
      let effective;
      if (Object.prototype.hasOwnProperty.call(co, fl.key)) {
        effective = co[fl.key] === true;
      } else if (strictOn && ['noImplicitAny', 'strictNullChecks', 'strictFunctionTypes'].includes(fl.key)) {
        effective = true;
      } else {
        effective = false;
      }
      if (effective) earnedWeight += fl.weight;
      scorecard.push({
        flag: fl.key,
        status: effective ? 'ON' : (Object.prototype.hasOwnProperty.call(co, fl.key) ? 'OFF' : 'UNSET'),
        effective,
        weight: fl.weight,
        description: fl.desc,
        line: findKeyLine(lines, fl.key),
      });
    }
    const strictnessScore = totalWeight ? Math.round((earnedWeight / totalWeight) * 100) : 0;

    // Static TSConfig findings
    if (co.strict === false) {
      findings.push({
        severity: 'warning',
        category: 'strictness',
        rule: 'ts-strict-disabled',
        line: findKeyLine(lines, 'strict'),
        target: 'compilerOptions.strict',
        message: 'compilerOptions.strict is explicitly set to false; enable strict mode for full type safety.',
      });
    } else if (!Object.prototype.hasOwnProperty.call(co, 'strict') && !extendsList.length) {
      findings.push({
        severity: 'warning',
        category: 'strictness',
        rule: 'ts-strict-omitted',
        line: findKeyLine(lines, 'compilerOptions'),
        target: 'compilerOptions.strict',
        message: 'compilerOptions.strict is not enabled and no base config is extended.',
      });
    }

    if (co.noImplicitAny === false) {
      findings.push({
        severity: 'warning',
        category: 'strictness',
        rule: 'ts-no-implicit-any-disabled',
        line: findKeyLine(lines, 'noImplicitAny'),
        target: 'compilerOptions.noImplicitAny',
        message: 'noImplicitAny is disabled; untyped parameters and variables silently default to any.',
      });
    }

    if (co.strictNullChecks === false) {
      findings.push({
        severity: 'warning',
        category: 'strictness',
        rule: 'ts-strict-null-checks-disabled',
        line: findKeyLine(lines, 'strictNullChecks'),
        target: 'compilerOptions.strictNullChecks',
        message: 'strictNullChecks is disabled; null and undefined dereferences will not be caught at compile time.',
      });
    }

    if (co.allowJs === true && co.checkJs !== true) {
      findings.push({
        severity: 'warning',
        category: 'type-safety',
        rule: 'ts-allowjs-without-checkjs',
        line: findKeyLine(lines, 'allowJs'),
        target: 'compilerOptions.allowJs',
        message: 'allowJs is true without checkJs: true; JavaScript files are included without type checking.',
      });
    }

    const mod = String(co.module || '').toLowerCase();
    const modRes = String(co.moduleResolution || '').toLowerCase();
    if (((mod === 'nodenext' || mod === 'node16') && (modRes === 'node' || modRes === 'node10' || modRes === 'classic'))
      || (modRes === 'bundler' && mod === 'commonjs')
      || ((modRes === 'nodenext' || modRes === 'node16') && mod && mod !== 'nodenext' && mod !== 'node16')) {
      findings.push({
        severity: 'error',
        category: 'compatibility',
        rule: 'ts-module-resolution-conflict',
        line: findKeyLine(lines, 'moduleResolution'),
        target: 'compilerOptions.moduleResolution',
        message: `Conflicting module ("${co.module}") and moduleResolution ("${co.moduleResolution}").`,
      });
    }

    const targetVal = String(co.target || '').toLowerCase();
    if (targetVal === 'es3' || targetVal === 'es5') {
      findings.push({
        severity: 'warning',
        category: 'modernization',
        rule: 'ts-legacy-target',
        line: findKeyLine(lines, 'target'),
        target: 'compilerOptions.target',
        message: `compilerOptions.target is set to legacy "${co.target}"; consider ES2020 or newer.`,
      });
    }

    for (const ex of excludeList) {
      if (BROAD_EXCLUDE_PATTERNS.has(ex.trim())) {
        findings.push({
          severity: 'warning',
          category: 'scope',
          rule: 'ts-broad-exclude',
          line: findKeyLine(lines, 'exclude'),
          target: `exclude[${ex}]`,
          message: `Overly broad exclude pattern "${ex}" may hide application source files from TypeScript.`,
        });
      }
    }

    const pathEntries = Object.entries(pathsObj);
    if (pathEntries.length && !co.baseUrl) {
      const hasNonDotRelative = pathEntries.some(([, arr]) => Array.isArray(arr) && arr.some((p) => typeof p === 'string' && !p.startsWith('./') && !p.startsWith('../') && !p.startsWith('/')));
      if (hasNonDotRelative) {
        findings.push({
          severity: 'warning',
          category: 'resolution',
          rule: 'ts-paths-without-baseurl',
          line: findKeyLine(lines, 'paths'),
          target: 'compilerOptions.paths',
          message: 'compilerOptions.paths uses non-relative targets without baseUrl.',
        });
      }
    }

    // Build rows
    if (extendsList.length) {
      addRow({
        line: findKeyLine(lines, 'extends'),
        kind: 'extends',
        name: 'extends',
        signature: extendsList.join(', '),
        badge: `${extendsList.length} base`,
        risk: 'OK',
        errorCount: 0,
        warningCount: 0,
        findings: [],
        attrs: extendsList.map((e, idx) => ({ key: `base #${idx + 1}`, value: e })),
        raw: JSON.stringify({ extends: data.extends }, null, 2),
      });
    }

    for (const [k, v] of Object.entries(co)) {
      if (k === 'paths') continue;
      const rf = findings.filter((f) => f.target === `compilerOptions.${k}`);
      const errC = rf.filter((f) => f.severity === 'error').length;
      const warnC = rf.filter((f) => f.severity === 'warning').length;
      const valStr = typeof v === 'object' ? JSON.stringify(v) : String(v);
      addRow({
        line: findKeyLine(lines, k),
        kind: 'compilerOption',
        name: k,
        signature: valStr,
        badge: typeof v,
        risk: errC ? `${errC} error(s)` : (warnC ? `${warnC} warning(s)` : 'OK'),
        errorCount: errC,
        warningCount: warnC,
        findings: rf,
        attrs: [{ key: 'option', value: k }, { key: 'value', value: valStr }, { key: 'type', value: typeof v }],
        raw: `"${k}": ${JSON.stringify(v, null, 2)}`,
      });
    }

    if (pathEntries.length) {
      const rf = findings.filter((f) => f.target === 'compilerOptions.paths');
      const errC = rf.filter((f) => f.severity === 'error').length;
      const warnC = rf.filter((f) => f.severity === 'warning').length;
      addRow({
        line: findKeyLine(lines, 'paths'),
        kind: 'paths',
        name: 'compilerOptions.paths',
        signature: `${pathEntries.length} path alias(es): ${pathEntries.slice(0, 3).map(([a]) => a).join(', ')}`,
        badge: `${pathEntries.length} aliases`,
        risk: errC ? `${errC} error(s)` : (warnC ? `${warnC} warning(s)` : 'OK'),
        errorCount: errC,
        warningCount: warnC,
        findings: rf,
        attrs: pathEntries.map(([alias, targets]) => ({ key: alias, value: Array.isArray(targets) ? targets.join(', ') : String(targets) })),
        raw: JSON.stringify({ paths: pathsObj }, null, 2),
      });
    }

    if (includeList.length || excludeList.length || refsList.length) {
      const rf = findings.filter((f) => f.target.startsWith('exclude['));
      const warnC = rf.length;
      addRow({
        line: findKeyLine(lines, includeList.length ? 'include' : (excludeList.length ? 'exclude' : 'references')),
        kind: 'scope',
        name: 'include / exclude / references',
        signature: `include=${includeList.length} · exclude=${excludeList.length} · references=${refsList.length}`,
        badge: 'scope',
        risk: warnC ? `${warnC} warning(s)` : 'OK',
        errorCount: 0,
        warningCount: warnC,
        findings: rf,
        attrs: [
          { key: 'include', value: includeList.join(', ') || '(default)' },
          { key: 'exclude', value: excludeList.join(', ') || '(default)' },
          { key: 'references', value: refsList.map((r) => (r && r.path) || JSON.stringify(r)).join(', ') || '(none)' },
        ],
        raw: JSON.stringify({ include: data.include, exclude: data.exclude, references: data.references }, null, 2),
      });
    }

    const findingErrors = findings.filter((f) => f.severity === 'error').length;
    const findingWarnings = findings.filter((f) => f.severity === 'warning').length;

    return {
      fileName,
      configKind: 'tsconfig',
      totalLines: lines.length,
      extendsList,
      compilerOptions: co,
      paths: pathEntries,
      include: includeList,
      exclude: excludeList,
      rules: [],
      plugins: [],
      scorecard,
      strictnessScore,
      findings,
      rows,
      stats: {
        rowCount: rows.length,
        optionCount: Object.keys(co).length,
        ruleCount: 0,
        extendsCount: extendsList.length,
        pathsCount: pathEntries.length,
        pluginsCount: 0,
        strictnessScore,
        findingErrors,
        findingWarnings,
      },
    };
  }

  // ESLint config (.eslintrc.json / .eslintrc)
  const plugins = Array.isArray(data.plugins) ? data.plugins.map(String) : [];
  const rulesObj = (data.rules && typeof data.rules === 'object') ? data.rules : {};
  const overrides = Array.isArray(data.overrides) ? data.overrides : [];
  const ignorePatterns = Array.isArray(data.ignorePatterns)
    ? data.ignorePatterns.map(String)
    : (typeof data.ignorePatterns === 'string' ? [data.ignorePatterns] : []);

  const rules = [];
  let errRules = 0;
  let warnRules = 0;
  let offRules = 0;

  for (const [ruleName, ruleVal] of Object.entries(rulesObj)) {
    const sev = normalizeRuleSeverity(ruleVal);
    if (sev === 'error') errRules += 1;
    else if (sev === 'warn') warnRules += 1;
    else if (sev === 'off') offRules += 1;

    const line = findKeyLine(lines, ruleName);
    const opts = Array.isArray(ruleVal) ? ruleVal.slice(1) : [];
    rules.push({ name: ruleName, severity: sev, options: opts, rawValue: ruleVal, line });

    if (sev === 'off' && SECURITY_RULES.has(ruleName)) {
      findings.push({
        severity: 'error',
        category: 'security',
        rule: 'eslint-security-rule-disabled',
        line,
        target: `rules.${ruleName}`,
        message: `Security rule "${ruleName}" is turned off; re-enable as "error" to prevent code-injection hazards.`,
      });
    } else if (sev === 'off' && TYPE_SAFETY_RULES.has(ruleName)) {
      findings.push({
        severity: 'warning',
        category: 'type-safety',
        rule: 'eslint-type-rule-disabled',
        line,
        target: `rules.${ruleName}`,
        message: `Type-safety rule "${ruleName}" is disabled ("off").`,
      });
    }
  }

  if (data.root !== true) {
    findings.push({
      severity: 'warning',
      category: 'scope',
      rule: 'eslint-missing-root',
      line: 1,
      target: 'root',
      message: '"root": true is not set; ESLint will keep searching parent folders for additional configs.',
    });
  }

  if (data.parser === 'babel-eslint') {
    findings.push({
      severity: 'warning',
      category: 'deprecation',
      rule: 'eslint-deprecated-parser',
      line: findKeyLine(lines, 'parser'),
      target: 'parser',
      message: 'Parser "babel-eslint" is deprecated; migrate to "@babel/eslint-parser".',
    });
  }

  for (const ig of ignorePatterns) {
    if (BROAD_EXCLUDE_PATTERNS.has(ig.trim())) {
      findings.push({
        severity: 'warning',
        category: 'scope',
        rule: 'eslint-broad-ignore',
        line: findKeyLine(lines, 'ignorePatterns'),
        target: `ignorePatterns[${ig}]`,
        message: `Overly broad ignorePatterns entry "${ig}" may skip linting source files.`,
      });
    }
  }

  const totalRules = rules.length;
  const strictnessScore = totalRules > 0
    ? Math.round(((errRules * 1.0 + warnRules * 0.5) / totalRules) * 100)
    : (extendsList.length ? 70 : 0);

  scorecard.push(
    { flag: 'root', status: data.root === true ? 'ON' : 'UNSET', effective: data.root === true, weight: 20, description: 'Stops ESLint from looking in parent directories', line: findKeyLine(lines, 'root') },
    { flag: 'error rules', status: `${errRules}`, effective: errRules > 0, weight: 40, description: 'Rules enforced as errors', line: findKeyLine(lines, 'rules') },
    { flag: 'warn rules', status: `${warnRules}`, effective: warnRules > 0, weight: 20, description: 'Rules enforced as warnings', line: findKeyLine(lines, 'rules') },
    { flag: 'off rules', status: `${offRules}`, effective: offRules === 0, weight: 20, description: 'Explicitly disabled rules', line: findKeyLine(lines, 'rules') },
  );

  if (extendsList.length) {
    addRow({
      line: findKeyLine(lines, 'extends'),
      kind: 'extends',
      name: 'extends',
      signature: extendsList.join(', '),
      badge: `${extendsList.length} preset(s)`,
      risk: 'OK',
      errorCount: 0,
      warningCount: 0,
      findings: [],
      attrs: extendsList.map((e, idx) => ({ key: `preset #${idx + 1}`, value: e })),
      raw: JSON.stringify({ extends: data.extends }, null, 2),
    });
  }

  if (plugins.length || data.parser) {
    const rf = findings.filter((f) => f.target === 'parser');
    const warnC = rf.length;
    addRow({
      line: findKeyLine(lines, plugins.length ? 'plugins' : 'parser'),
      kind: 'plugins',
      name: 'parser & plugins',
      signature: `parser=${data.parser || '(default)'} · plugins=${plugins.join(', ') || '(none)'}`,
      badge: `${plugins.length} plugin(s)`,
      risk: warnC ? `${warnC} warning(s)` : 'OK',
      errorCount: 0,
      warningCount: warnC,
      findings: rf,
      attrs: [
        { key: 'parser', value: data.parser || '(default)' },
        { key: 'plugins', value: plugins.join(', ') || '(none)' },
        { key: 'overrides', value: String(overrides.length) },
      ],
      raw: JSON.stringify({ parser: data.parser, plugins: data.plugins }, null, 2),
    });
  }

  for (const r of rules) {
    const rf = findings.filter((f) => f.target === `rules.${r.name}`);
    const errC = rf.filter((f) => f.severity === 'error').length;
    const warnC = rf.filter((f) => f.severity === 'warning').length;
    addRow({
      line: r.line,
      kind: 'rule',
      name: r.name,
      signature: r.options.length ? `${r.severity} ${JSON.stringify(r.options)}` : r.severity,
      badge: r.severity.toUpperCase(),
      risk: errC ? `${errC} error(s)` : (warnC ? `${warnC} warning(s)` : 'OK'),
      errorCount: errC,
      warningCount: warnC,
      findings: rf,
      attrs: [
        { key: 'rule', value: r.name },
        { key: 'severity', value: r.severity },
        { key: 'options', value: r.options.length ? JSON.stringify(r.options) : '(none)' },
      ],
      raw: `"${r.name}": ${JSON.stringify(r.rawValue, null, 2)}`,
    });
  }

  const findingErrors = findings.filter((f) => f.severity === 'error').length;
  const findingWarnings = findings.filter((f) => f.severity === 'warning').length;

  return {
    fileName,
    configKind: 'eslint',
    totalLines: lines.length,
    extendsList,
    compilerOptions: {},
    paths: [],
    include: [],
    exclude: ignorePatterns,
    rules,
    plugins,
    scorecard,
    strictnessScore,
    findings,
    rows,
    stats: {
      rowCount: rows.length,
      optionCount: 0,
      ruleCount: rules.length,
      extendsCount: extendsList.length,
      pathsCount: 0,
      pluginsCount: plugins.length,
      strictnessScore,
      findingErrors,
      findingWarnings,
    },
  };
}

function buildAuditMarkdown(entries) {
  const lines = ['# TypeScript & ESLint Strictness & Migration Audit', ''];
  lines.push(`Generated offline from ${entries.length} config file(s). No \`tsc\` or \`eslint\` processes were started.`, '');
  lines.push('## Summary', '');
  lines.push('| File | Kind | Strictness | Options / Rules | Extends | Errors | Warnings |');
  lines.push('| --- | --- | ---: | ---: | ---: | ---: | ---: |');
  for (const { fileName, parsed } of entries) {
    const s = parsed.stats;
    const count = parsed.configKind === 'tsconfig' ? s.optionCount : s.ruleCount;
    lines.push(`| ${fileName} | ${parsed.configKind} | ${s.strictnessScore}% | ${count} | ${s.extendsCount} | ${s.findingErrors} | ${s.findingWarnings} |`);
  }
  lines.push('');

  for (const { fileName, parsed } of entries) {
    lines.push(`## ${fileName} (${parsed.configKind}, ${parsed.stats.strictnessScore}% strictness)`, '');
    if (parsed.scorecard.length) {
      lines.push('### Strictness Scorecard', '');
      lines.push('| Flag / Metric | Status | Description |');
      lines.push('| --- | --- | --- |');
      for (const sc of parsed.scorecard) {
        lines.push(`| \`${sc.flag}\` | ${sc.status} | ${sc.description} |`);
      }
      lines.push('');
    }
    if (parsed.findings.length) {
      lines.push('### Findings', '');
      lines.push('| Severity | Rule | Line | Target | Detail |');
      lines.push('| --- | --- | ---: | --- | --- |');
      for (const f of parsed.findings) {
        lines.push(`| ${f.severity.toUpperCase()} | \`${f.rule}\` | ${f.line} | \`${f.target}\` | ${f.message} |`);
      }
      lines.push('');
    } else {
      lines.push('No static strictness, compatibility or security findings.', '');
    }
  }
  return lines.join('\n');
}

function buildDiffMarkdown(leftName, left, rightName, right) {
  const lines = [`# Config Diff: ${leftName} vs ${rightName}`, ''];
  lines.push('| Metric | Baseline | Comparison | Delta |');
  lines.push('| --- | ---: | ---: | ---: |');
  const rows = [
    ['Strictness %', left.stats.strictnessScore, right.stats.strictnessScore],
    ['Options', left.stats.optionCount, right.stats.optionCount],
    ['Rules', left.stats.ruleCount, right.stats.ruleCount],
    ['Extends', left.stats.extendsCount, right.stats.extendsCount],
    ['Errors', left.stats.findingErrors, right.stats.findingErrors],
    ['Warnings', left.stats.findingWarnings, right.stats.findingWarnings],
  ];
  for (const [label, a, b] of rows) {
    const d = b - a;
    lines.push(`| ${label} | ${a} | ${b} | ${d >= 0 ? `+${d}` : d} |`);
  }
  lines.push('');

  const added = [];
  const removed = [];
  const changed = [];

  if (left.configKind === 'tsconfig' && right.configKind === 'tsconfig') {
    const lco = left.compilerOptions || {};
    const rco = right.compilerOptions || {};
    const keys = new Set([...Object.keys(lco), ...Object.keys(rco)]);
    for (const k of [...keys].sort()) {
      const hasL = Object.prototype.hasOwnProperty.call(lco, k);
      const hasR = Object.prototype.hasOwnProperty.call(rco, k);
      if (hasL && !hasR) removed.push(`Removed \`compilerOptions.${k}\` (was \`${JSON.stringify(lco[k])}\`)`);
      else if (!hasL && hasR) added.push(`Added \`compilerOptions.${k}\` = \`${JSON.stringify(rco[k])}\``);
      else if (JSON.stringify(lco[k]) !== JSON.stringify(rco[k])) {
        changed.push(`Changed \`compilerOptions.${k}\`: \`${JSON.stringify(lco[k])}\` -> \`${JSON.stringify(rco[k])}\``);
      }
    }
  } else {
    const lMap = new Map(left.rules.map((r) => [r.name, r]));
    const rMap = new Map(right.rules.map((r) => [r.name, r]));
    const keys = new Set([...lMap.keys(), ...rMap.keys()]);
    for (const k of [...keys].sort()) {
      const lr = lMap.get(k);
      const rr = rMap.get(k);
      if (lr && !rr) removed.push(`Removed rule \`${k}\` (was \`${lr.severity}\`)`);
      else if (!lr && rr) added.push(`Added rule \`${k}\` (\`${rr.severity}\`)`);
      else if (lr.severity !== rr.severity || JSON.stringify(lr.options) !== JSON.stringify(rr.options)) {
        changed.push(`Changed rule \`${k}\`: \`${lr.severity}\` -> \`${rr.severity}\``);
      }
    }
  }

  lines.push(`## Changed (${changed.length})`, '');
  lines.push(...(changed.length ? changed.map((x) => `- ${x}`) : ['- None.']), '');
  lines.push(`## Added (${added.length})`, '');
  lines.push(...(added.length ? added.map((x) => `- ${x}`) : ['- None.']), '');
  lines.push(`## Removed (${removed.length})`, '');
  lines.push(...(removed.length ? removed.map((x) => `- ${x}`) : ['- None.']), '');

  return lines.join('\n');
}

function csvCell(v) {
  const s = String(v == null ? '' : v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function buildInventoryCsv(parsed) {
  const rows = [['Kind', 'Name', 'ValueOrSeverity', 'Badge', 'Status', 'Line']];
  for (const r of parsed.rows) {
    rows.push([r.kind, r.name, r.signature, r.badge, r.risk, r.line]);
  }
  return rows.map((r) => r.map(csvCell).join(',')).join('\n') + '\n';
}

function buildInventoryMarkdown(parsed, fileName) {
  const lines = [`# Config Inventory: ${fileName}`, ''];
  lines.push(`- **Config kind**: ${parsed.configKind}`);
  lines.push(`- **Strictness score**: ${parsed.stats.strictnessScore}%`);
  lines.push(`- **Extends**: ${parsed.extendsList.join(', ') || '(none)'}`);
  lines.push(`- **Findings**: ${parsed.stats.findingErrors} error(s), ${parsed.stats.findingWarnings} warning(s)`, '');
  lines.push('## Entries', '');
  lines.push('| Line | Kind | Name | Value / Severity | Status |');
  lines.push('| ---: | --- | --- | --- | --- |');
  for (const r of parsed.rows) {
    lines.push(`| ${r.line} | ${r.kind} | \`${r.name}\` | \`${r.signature}\` | ${r.risk} |`);
  }
  lines.push('');
  return lines.join('\n');
}

module.exports = {
  parseConfigFile,
  stripJsonc,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildInventoryCsv,
  buildInventoryMarkdown,
  STRICTNESS_FLAGS,
  SECURITY_RULES,
  TYPE_SAFETY_RULES,
};
