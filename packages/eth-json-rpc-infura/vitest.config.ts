import { basename } from 'node:path';
import { defineConfig, mergeConfig } from 'vitest/config';

import baseConfig from '../../vitest.config.packages.js';

export default mergeConfig(
  baseConfig,
  defineConfig({
    test: {
      name: basename(import.meta.dirname),

      coverage: {
        thresholds: {
          // TODO: Fix lack of coverage and restore to 100%
          branches: 57.44,
          functions: 40,
          lines: 34.78,
          statements: 33.8,
        },
      },
    },
  }),
);
