import { defineConfig } from 'vitest/config';

/**
 * For a detailed explanation of each option, visit:
 * https://vitest.dev/config/
 */
export default defineConfig({
  test: {
    // Vitest enables watch mode by default. We disable it here, so it can be
    // explicitly enabled with `yarn test:watch`.
    watch: false,

    // The files to include in the test run.
    include: ['tests/**/*.test.ts'],

    // The ganache-backed tests mine blocks and poll for them, so they need
    // more than the default timeout.
    testTimeout: 30_000,

    // Restore the original implementation of spied-on functions between tests,
    // so a spy cannot leak from one test into the next.
    restoreMocks: true,

    coverage: {
      enabled: true,

      // Configure the coverage provider. We use `istanbul` here, because it
      // is more stable than `v8`.
      provider: 'istanbul',

      // The files to include in the coverage report.
      include: ['src/**/*.ts'],

      // Coverage thresholds. If the coverage is below these thresholds, the
      // test will fail.
      thresholds: {
        // Auto-update the coverage thresholds. When this is enabled, the
        // thresholds will be updated automatically when the coverage is
        // above the current thresholds.
        autoUpdate: true,

        branches: 70.11,
        functions: 89.87,
        lines: 84.43,
        statements: 84.84,
      },
    },

    typecheck: {
      enabled: true,
    },
  },
});
