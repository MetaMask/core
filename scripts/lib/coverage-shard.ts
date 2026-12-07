import type { FileCoverageData } from '@vitest/istanbul-lib-coverage';

/**
 * The coverage of files, keyed by absolute path.
 */
export type FileCoverages = Record<string, FileCoverageData>;

/**
 * Check whether any statement, function, or branch of a file ran.
 *
 * @param fileCoverage - The coverage of a file.
 * @returns Whether anything ran.
 */
export function hasHits(fileCoverage: FileCoverageData): boolean {
  return (
    Object.values(fileCoverage.s).some((count) => count > 0) ||
    Object.values(fileCoverage.f).some((count) => count > 0) ||
    Object.values(fileCoverage.b).some((counts) =>
      counts.some((count) => count > 0),
    )
  );
}

/**
 * Get the part of the coverage of a test shard that is needed to merge the
 * coverage of all shards.
 *
 * A shard reports the files that its tests loaded, but most of those did not
 * run, which does not add anything to the merged coverage. So this only keeps
 * the files that ran. Files that no shard tests are still counted as uncovered,
 * because a separate job reports the (zero) coverage of every file.
 *
 * @param coverage - The coverage of the shard.
 * @returns The coverage to keep.
 */
export function extractTestedCoverage(coverage: FileCoverages): FileCoverages {
  return Object.fromEntries(
    Object.entries(coverage).filter(([, fileCoverage]) =>
      hasHits(fileCoverage),
    ),
  );
}
