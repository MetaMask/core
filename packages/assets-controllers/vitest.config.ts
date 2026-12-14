import { basename } from 'node:path';
import { defineConfig, mergeConfig } from 'vitest/config';

import baseConfig from '../../vitest.config.packages.js';

export default mergeConfig(
  baseConfig,
  defineConfig({
    test: {
      name: basename(import.meta.dirname),

      // We rely on `window` to make requests
      environment: 'jsdom',

      coverage: {
        exclude: ['**/__fixtures__/**'],

        thresholds: {
          branches: 92.13,
          functions: 99.8,
          lines: 98.18,
          statements: 98.2,
        },
      },
    },
  }),
);
