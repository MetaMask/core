import type { KnipConfig } from 'knip';

const config: KnipConfig = {
  // Type tests are run by Vitest's typechecker, which Knip does not detect.
  entry: ['src/**/*.test-d.ts'],
  // Yarn plugins, loaded by Yarn itself and configured in `.yarnrc.yml`.
  ignore: ['lavamoat/**'],
  ignoreDependencies: [
    // Invoked through `yarn allow-scripts`, configured in `package.json`.
    '@lavamoat/allow-scripts',
    // Referenced from `.yarnrc.yml` and `package.json` (`lavamoat`), not code.
    '@lavamoat/preinstall-always-fail',
  ],
};

export default config;
