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

const directories =
  changedPaths && changedPaths !== 'full'
    ? (JSON.parse(changedPaths) as string[])
    : await getPackageDirectories();

const [coverageMap, thresholds] = await Promise.all([
  readCoverage(coverageDirectory),
  getCoverageThresholds(directories),
]);

const errors = checkThresholds(coverageMap, thresholds, process.cwd());
for (const error of errors) {
  console.error(error);
}

const total = coverageMap.getCoverageSummary().toJSON();
console.log(
  `Merged coverage of ${coverageMap.files().length} files: ${METRICS.map(
    (metric) => `${metric} ${total[metric].pct}%`,
  ).join(', ')}.`,
);

if (errors.length > 0) {
  process.exitCode = 1;
}
