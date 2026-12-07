import { createCoverageMap } from '@vitest/istanbul-lib-coverage';
import type {
  CoverageMap,
  CoverageMapData,
  CoverageSummaryData,
} from '@vitest/istanbul-lib-coverage';
import { readdir } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';

import {
  getTestedPackages,
  loadPackageCoverage,
  translateThresholds,
} from './create-vitest-config.ts';
import type { Thresholds } from './create-vitest-config.ts';

export const METRICS = [
  'statements',
  'branches',
  'functions',
  'lines',
] as const;

/**
 * Get the coverage thresholds of multiple packages, translated to globs
 * relative to the monorepo root. These are the same thresholds that
 * `createRootConfig` passes to Vitest when merging reports.
 *
 * @param directories - The package directories, relative to the monorepo root
 * (e.g., `packages/foo`). Packages without a Vitest config are skipped.
 * @returns The thresholds, keyed by glob relative to the monorepo root.
 */
export async function getCoverageThresholds(
  directories: string[],
): Promise<Record<string, Thresholds>> {
  const packages = await getTestedPackages(directories);
  const coverages = await Promise.all(packages.map(loadPackageCoverage));

  let thresholds: Record<string, Thresholds> = {};
  for (const [index, directory] of packages.entries()) {
    const { thresholds: packageThresholds } = coverages[index];
    if (packageThresholds) {
      thresholds = {
        ...thresholds,
        ...translateThresholds(directory, packageThresholds),
      };
    }
  }

  return thresholds;
}

/**
 * Read the Vitest blob reports in a directory, and merge their coverage. The
 * blobs already contain Istanbul coverage, so merging is a matter of adding
 * the counters of the files together.
 *
 * Parsing the blobs is slow and blocks the thread, so it is spread over worker
 * threads. Each worker merges the coverage of its share of the blobs, and the
 * partial results are merged here.
 *
 * @param directory - The directory with the blob reports.
 * @returns The merged coverage.
 */
export async function readCoverage(directory: string): Promise<CoverageMap> {
  const filenames = await readdir(directory);
  if (filenames.length === 0) {
    throw new Error(`No blob reports found in "${directory}".`);
  }

  const workerCount = Math.min(filenames.length, availableParallelism());
  const shares: string[][] = Array.from({ length: workerCount }, () => []);
  for (const [index, filename] of filenames.entries()) {
    shares[index % workerCount].push(path.join(directory, filename));
  }

  const partials = await Promise.all(
    shares.map(
      async (share) =>
        await new Promise<CoverageMapData>((resolve, reject) => {
          const worker = new Worker(
            new URL('./merge-coverage-worker.ts', import.meta.url),
            { workerData: share },
          );

          worker.once('message', resolve);
          worker.once('error', reject);
          worker.once('exit', (code) => {
            if (code !== 0) {
              reject(new Error(`Coverage worker exited with code ${code}.`));
            }
          });
        }),
    ),
  );

  const coverageMap = createCoverageMap({});
  for (const partial of partials) {
    coverageMap.merge(partial);
  }

  return coverageMap;
}

/**
 * Check a coverage summary against thresholds. Like Vitest, positive
 * thresholds are minimum percentages, and negative thresholds are the maximum
 * number of uncovered items.
 *
 * @param name - The name to use in the errors, i.e., the glob.
 * @param summary - The coverage summary.
 * @param thresholds - The thresholds, by metric.
 * @returns The errors, or an empty array if all thresholds are met.
 */
export function checkSummary(
  name: string,
  summary: CoverageSummaryData,
  thresholds: Thresholds,
): string[] {
  const errors: string[] = [];

  for (const metric of METRICS) {
    const threshold = thresholds[metric];
    if (typeof threshold !== 'number') {
      continue;
    }

    const { pct, total, covered } = summary[metric];

    if (threshold >= 0) {
      // `pct` is "Unknown" when there is nothing to cover, which Vitest does
      // not treat as a failure either.
      if (typeof pct === 'number' && pct < threshold) {
        errors.push(
          `Coverage for ${metric} (${pct}%) does not meet "${name}" threshold (${threshold}%)`,
        );
      }
    } else if (total - covered > -threshold) {
      errors.push(
        `Uncovered ${metric} (${total - covered}) exceed "${name}" threshold (${-threshold})`,
      );
    }
  }

  return errors;
}

/**
 * Check merged coverage against thresholds.
 *
 * @param coverageMap - The merged coverage.
 * @param thresholds - The thresholds, keyed by glob relative to `root`.
 * @param root - The monorepo root.
 * @returns The errors, or an empty array if all thresholds are met.
 */
export function checkThresholds(
  coverageMap: CoverageMap,
  thresholds: Record<string, Thresholds>,
  root: string,
): string[] {
  const files = coverageMap.files();
  const relativeFiles = files.map((file) =>
    path.relative(root, file).replaceAll(path.sep, '/'),
  );

  return Object.entries(thresholds).flatMap(([glob, globThresholds]) => {
    const globCoverageMap = createCoverageMap({});
    for (const [index, file] of files.entries()) {
      // oxlint-disable-next-line n/no-unsupported-features/node-builtins
      if (path.matchesGlob(relativeFiles[index], glob)) {
        globCoverageMap.addFileCoverage(coverageMap.fileCoverageFor(file));
      }
    }

    return checkSummary(
      glob,
      globCoverageMap.getCoverageSummary().toJSON(),
      globThresholds,
    );
  });
}
