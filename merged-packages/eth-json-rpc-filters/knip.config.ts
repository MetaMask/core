import type { KnipConfig } from 'knip';

const config: KnipConfig = {
  ignoreDependencies: [
    // Invoked through `yarn allow-scripts`, configured in `package.json`.
    '@lavamoat/allow-scripts',
    // Only installed to make a plain `npm install` fail, see the `preinstall`
    // script of that package.
    '@lavamoat/preinstall-always-fail',
  ],
};

export default config;
