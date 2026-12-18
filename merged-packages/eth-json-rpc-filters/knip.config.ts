import type { KnipConfig } from 'knip';

const config: KnipConfig = {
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
