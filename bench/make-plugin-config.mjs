// THROWAWAY. Derives `oxlint.plugin.config.ts` from `oxlint.config.ts` by
// swapping the native `no-restricted-imports` rule for the JS plugin rule, so
// the plugin variant is otherwise identical to the native one.
import { readFileSync, writeFileSync } from 'node:fs';

const source = readFileSync('oxlint.config.ts', 'utf8');

const nativeRule =
  /'eslint\/no-restricted-imports': \[\s*'error',\s*\{\s*paths: getUtilsReexportPaths\(.*?\),\s*\},\s*\],/s;
if (!nativeRule.test(source)) {
  throw new Error('Could not find the native rule in oxlint.config.ts');
}

const config = source
  .replace(nativeRule, "'utils-reexports/no-restricted-reexports': 'error',")
  .replace(
    'export default createConfig({\n  extends: [base],',
    "export default createConfig({\n  extends: [base],\n  jsPlugins: ['./scripts/lib/tmp-reexports-plugin.mjs'],",
  );
if (!config.includes('jsPlugins')) {
  throw new Error('Could not add the plugin to oxlint.config.ts');
}

writeFileSync('oxlint.plugin.config.ts', config);
