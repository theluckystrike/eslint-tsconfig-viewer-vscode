'use strict';
module.exports = {
  prefix: 'zovoTslintview',
  triesKey: 'zovoTslintview.proTrial',
  slot: '#protools',
  tools: [
    { id: 'auditStrictness', title: 'Audit TSConfig and ESLint strictness', command: 'zovoTslintview.auditStrictness' },
    { id: 'diffConfigs', title: 'Compare two TSConfig or ESLint files', command: 'zovoTslintview.diffConfigs' },
    { id: 'exportRulesDoc', title: 'Export options and rules inventory', command: 'zovoTslintview.exportRulesDoc' },
  ],
};
