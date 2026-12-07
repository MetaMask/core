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
 * Vitest includes all files that can be covered in the coverage of every shard,
 * and most are not tested by that shard. So this only keeps the files that
 * ran. Files that no shard tests still have to be counted as uncovered, so a
 * share of the files that did not run is kept as well. The files are divided
 * over the shards by their position in the sorted list of files, which is the
 * same in every shard, so every file is kept by at least one shard.
 *
 * @param coverage - The coverage of the shard.
 * @param shard - The 1-based index of the shard.
 * @param shardCount - The total number of shards.
 * @returns The coverage to keep.
 */
export function extractTestedCoverage(
  coverage: FileCoverages,
  shard: number,
  shardCount: number,
): FileCoverages {
  const extracted: FileCoverages = {};

  for (const [index, file] of Object.keys(coverage).sort().entries()) {
    const fileCoverage = coverage[file];

    if (hasHits(fileCoverage) || index % shardCount === shard - 1) {
      extracted[file] = fileCoverage;
    }
  }

  return extracted;
}
