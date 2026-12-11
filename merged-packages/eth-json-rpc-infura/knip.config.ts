import type { KnipConfig } from 'knip';

const config: KnipConfig = {
  // Type tests are run by Vitest's typechecker, which Knip does not detect.
  entry: ['src/**/*.test-d.ts'],
  ignoreDependencies: [
    // Invoked through `yarn allow-scripts`, configured in `package.json`.
    '@lavamoat/allow-scripts',
  ],
};

export default config;
