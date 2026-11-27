# TSConfig & ESLint Inspector for VS Code

Inspect `tsconfig.json`, `tsconfig.*.json`, `jsconfig.json`, `.eslintrc.json` and `.eslintrc` files in VS Code without running `tsc`, invoking `eslint` or calling any cloud service. Monorepo TypeScript and ESLint configs often accumulate disabled security or type-safety rules, `allowJs` without `checkJs`, overly broad `exclude` patterns or conflicting `module` and `moduleResolution` settings. This extension parses JSONC and JSON configs locally in plain JavaScript with zero external processes or network calls.

![TSConfig & ESLint Inspector showing compilerOptions, extends, path aliases, strictness scorecard and static findings](images/screenshot.png)

## What it opens

- `tsconfig.json`, `tsconfig.*.json` and `jsconfig.json` files (including JSONC comments and trailing commas).
- `.eslintrc.json` and `.eslintrc` JSON config files.
- Any matching file via the Command Palette or Explorer context menu (Open in TSConfig & ESLint Inspector).
- Nothing to install, no `tsc` or `eslint` execution required, no cloud or network calls.

## The free part

- `compilerOptions`, `extends`, `paths`, `include`/`exclude`, `rules` and `plugins` explorer: lists every option, path alias, inherited config, plugin and rule with line number, category and effective value.
- Strictness scorecard: scores key TypeScript flags (`strict`, `noImplicitAny`, `strictNullChecks`, `skipLibCheck`, `isolatedModules`, `noUncheckedIndexedAccess`) and ESLint rule severities (`error`, `warn`, `off`) at a glance.
- Static findings: flags disabled security or type rules (`no-eval`, `@typescript-eslint/no-explicit-any`), `allowJs` without `checkJs`, overly broad `exclude` or `ignorePatterns`, conflicting `module` and `moduleResolution`, legacy `ES3`/`ES5` targets and missing `root: true`.

## The Pro tools, with 1 free try

Pro adds the strictness audit, config diff and inventory export steps: generate a Markdown TypeScript and ESLint strictness and migration audit for one file or a folder, compare two `tsconfig.json` or `.eslintrc.json` files in Markdown for relaxed or tightened options and rules, or export a Markdown and CSV `compilerOptions` and rule inventory locally. Your first try of each Pro tool is free. Zovo Pro is USD 19 once, and the team licence is USD 59.

## Why not plain text

Reading a 200-line `tsconfig.json` or `.eslintrc.json` in plain text makes it easy to miss a disabled `no-eval` rule, a `strictNullChecks: false` override, a `NodeNext`/`node` module resolution mismatch or an `exclude` glob that hides source files. A local inspector puts the strictness scorecard, options, rules and findings on one screen.

## More tools by Zovo

See full docs and install options at [vscode.zovo.one/extensions/zovo-eslint-tsconfig-viewer/](https://vscode.zovo.one/extensions/zovo-eslint-tsconfig-viewer/), browse all Zovo VS Code extensions at [vscode.zovo.one](https://vscode.zovo.one/), or explore [Zovo Pro](https://vscode.zovo.one/pro/).
