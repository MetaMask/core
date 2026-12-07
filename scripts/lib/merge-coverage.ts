import { createCoverageMap } from '@vitest/istanbul-lib-coverage';
import type {
  CoverageMap,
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
import { addCounters, deserialiseCoverage } from './file-coverage.ts';
import type { WorkerData, WorkerResult } from './merge-coverage-worker.ts';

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
 * Read the coverage files of the test shards in a directory (see
 * `extractTestedCoverage`), and merge them.
 *
 * The maps of a file (what is counted) are almost always the same in every
 * shard. For those, only the counters are added up, which is much cheaper than
 * merging by location. Files with different maps are merged by location.
 *
 * Parsing the files is slow and blocks the thread, so it is spread over worker
 * threads, which each post back the merged coverage of their share of the
 * files.
 *
 * @param directory - The directory with the coverage files.
 * @param workerCount - The maximum number of worker threads.
 * @returns The merged coverage.
 */
export async function readCoverage(
  directory: string,
  workerCount = availableParallelism(),
): Promise<CoverageMap> {
  const filenames = await readdir(directory);
  if (filenames.length === 0) {
    throw new Error(`No coverage files found in "${directory}".`);
  }

  const count = Math.min(filenames.length, workerCount);
  const shares: string[][] = Array.from({ length: count }, () => []);
  for (const [index, filename] of filenames.entries()) {
    shares[index % count].push(path.join(directory, filename));
  }

  const results = await Promise.all(
    shares.map(
      async (filePaths) =>
        await new Promise<WorkerResult>((resolve, reject) => {
          const worker = new Worker(
            new URL('./merge-coverage-worker.ts', import.meta.url),
            { workerData: { filePaths } satisfies WorkerData },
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

  // Combine the results of the workers, by file and hash of the maps.
  const merged: WorkerResult = {};
  for (const result of results) {
    for (const [file, variants] of Object.entries(result)) {
      merged[file] ??= {};
      const fileVariants = merged[file];

      for (const [hash, variant] of Object.entries(variants)) {
        const existing = fileVariants[hash];
        if (existing) {
          addCounters(existing.counters, variant.counters);
        } else {
          fileVariants[hash] = variant;
        }
      }
    }
  }

  const coverageMap = createCoverageMap({});
  for (const [file, variants] of Object.entries(merged)) {
    for (const { maps, counters } of Object.values(variants)) {
      // This merges by location if the file has more than one variant.
      coverageMap.addFileCoverage(deserialiseCoverage(file, maps, counters));
    }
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
