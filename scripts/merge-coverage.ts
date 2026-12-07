import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';

import { getPackageDirectories } from './lib/create-vitest-config.ts';
import {
  checkThresholds,
  getCoverageThresholds,
  METRICS,
  readCoverage,
} from './lib/merge-coverage.ts';

/**
 * Merge the coverage of the test shards in a directory (see
 * `extract-coverage.ts`), and check it against the coverage thresholds of the
 * packages.
 *
 * Usage: `merge-coverage.ts [coverage-directory]`. Set `CHANGED_PATHS` to a
 * JSON array of package directories to only check those packages, like the
 * test shards do. It is unset or `full` to check all packages.
 */

const { CHANGED_PATHS: changedPaths } = process.env;
const coverageDirectory = process.argv[2] ?? '.vitest/shard-coverage';
const start = performance.now();

/**
 * Run a step, and log how long it took.
 *
 * @param name - The name of the step.
 * @param step - The step.
 * @returns The result of the step.
 */
async function timed<Result>(
  name: string,
  step: () => Promise<Result> | Result,
): Promise<Result> {
  const stepStart = performance.now();
  const result = await step();
  console.log(`${name}: ${Math.round(performance.now() - stepStart)} ms`);
  return result;
}

const filenames = await readdir(coverageDirectory);
const sizes = await Promise.all(
  filenames.map(
    async (filename) =>
      (await stat(path.join(coverageDirectory, filename))).size,
  ),
);
console.log(
  `Reading ${filenames.length} coverage files (${Math.round(sizes.reduce((a, b) => a + b, 0) / 1e6)} MB)`,
);

const [coverageMap, thresholds] = await Promise.all([
  timed('Read coverage', async () => await readCoverage(coverageDirectory)),
  timed('Load thresholds', async () => {
    const directories =
      changedPaths && changedPaths !== 'full'
        ? (JSON.parse(changedPaths) as string[])
        : await getPackageDirectories();

    return await getCoverageThresholds(directories);
  }),
]);

const errors = await timed('Check thresholds', () =>
  checkThresholds(coverageMap, thresholds, process.cwd()),
);
for (const error of errors) {
  console.error(error);
}

const total = coverageMap.getCoverageSummary().toJSON();
console.log(
  `Merged coverage of ${coverageMap.files().length} files: ${METRICS.map(
    (metric) => `${metric} ${total[metric].pct}%`,
  ).join(', ')} (${Math.round(performance.now() - start)} ms)`,
);

if (errors.length > 0) {
  process.exitCode = 1;
}
