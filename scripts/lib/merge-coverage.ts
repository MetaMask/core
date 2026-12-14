import { createCoverageMap } from '@vitest/istanbul-lib-coverage';
import type {
  CoverageMap,
  CoverageSummaryData,
  FileCoverageData,
} from '@vitest/istanbul-lib-coverage';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import {
  getTestedPackages,
  loadPackageCoverage,
  translateThresholds,
} from './create-vitest-config.ts';

/**
 * The counters of a file's coverage, i.e., how often statements, functions, and
 * branches ran, as opposed to what is counted (the maps).
 */
type Counters = Pick<FileCoverageData, 's' | 'f' | 'b'>;

/**
 * The coverage thresholds of a glob. Positive values are minimum percentages,
 * and negative values are the maximum number of uncovered items.
 */
export type Thresholds = Partial<
  Record<'statements' | 'branches' | 'functions' | 'lines', number>
>;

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

  return packages.reduce<Record<string, Thresholds>>(
    (thresholds, directory, index) => {
      const { thresholds: packageThresholds } = coverages[index];
      if (!packageThresholds) {
        return thresholds;
      }

      return {
        ...thresholds,
        ...(translateThresholds(directory, packageThresholds) as Record<
          string,
          Thresholds
        >),
      };
    },
    {},
  );
}

/**
 * Serialise the maps of a file's coverage. Coverage with the same serialised
 * maps can be merged by adding up the counters, without matching statements,
 * functions, and branches by location.
 *
 * @param fileCoverage - The coverage of a file.
 * @returns The serialised maps.
 */
function serialiseMaps(fileCoverage: FileCoverageData): string {
  return JSON.stringify([
    fileCoverage.statementMap,
    fileCoverage.fnMap,
    fileCoverage.branchMap,
  ]);
}

/**
 * Restore coverage from serialised maps and counters.
 *
 * @param file - The path of the file.
 * @param maps - The serialised maps, from `serialiseMaps`.
 * @param counters - The counters.
 * @returns The coverage of the file.
 */
function deserialiseCoverage(
  file: string,
  maps: string,
  counters: Counters,
): FileCoverageData {
  const [statementMap, fnMap, branchMap] = JSON.parse(maps) as [
    FileCoverageData['statementMap'],
    FileCoverageData['fnMap'],
    FileCoverageData['branchMap'],
  ];

  return { path: file, statementMap, fnMap, branchMap, ...counters };
}

/**
 * Add the counters of a file's coverage to existing counters. Both must be for
 * the same maps.
 *
 * @param target - The counters to add to. This is modified.
 * @param source - The counters to add.
 */
function addCounters(target: Counters, source: Counters): void {
  for (const [key, count] of Object.entries(source.s)) {
    target.s[key] += count;
  }

  for (const [key, count] of Object.entries(source.f)) {
    target.f[key] += count;
  }

  for (const [key, counts] of Object.entries(source.b)) {
    const targetCounts = target.b[key];
    for (const [index, count] of counts.entries()) {
      targetCounts[index] += count;
    }
  }
}

/**
 * Read the coverage files of the test shards in a directory (see
 * `extract-coverage.ts`), and merge them.
 *
 * The maps of a file (what is counted) are almost always the same in every
 * shard. For those, only the counters are added up, which is much cheaper than
 * merging by location. Files with different maps are merged by location.
 *
 * @param directory - The directory with the coverage files.
 * @returns The merged coverage.
 */
export async function readCoverage(directory: string): Promise<CoverageMap> {
  const filenames = await readdir(directory);
  if (filenames.length === 0) {
    throw new Error(`No coverage files found in "${directory}".`);
  }

  // The summed counters of each file, by serialised maps. A file has more than
  // one set of maps if its maps differ between shards.
  const countersByFile: Record<string, Record<string, Counters>> = {};

  for (const filename of filenames) {
    const content = await readFile(path.join(directory, filename), 'utf8');
    const coverage = JSON.parse(content) as Record<string, FileCoverageData>;

    for (const [file, fileCoverage] of Object.entries(coverage)) {
      const maps = serialiseMaps(fileCoverage);

      countersByFile[file] ??= {};

      const countersByMaps = countersByFile[file];
      if (countersByMaps[maps]) {
        addCounters(countersByMaps[maps], fileCoverage);
        continue;
      }

      countersByMaps[maps] = {
        s: fileCoverage.s,
        f: fileCoverage.f,
        b: fileCoverage.b,
      };
    }
  }

  const coverageMap = createCoverageMap({});
  for (const [file, countersByMaps] of Object.entries(countersByFile)) {
    for (const [maps, counters] of Object.entries(countersByMaps)) {
      // This merges by location if the file has more than one set of maps.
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
