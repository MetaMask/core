import type { FileCoverageData } from '@vitest/istanbul-lib-coverage';
import { createHash } from 'node:crypto';

/**
 * The maps of a file's coverage, i.e., what is counted, as opposed to how
 * often.
 */
export type Maps = Pick<
  FileCoverageData,
  'statementMap' | 'fnMap' | 'branchMap'
>;

/**
 * The counters of a file's coverage.
 */
export type Counters = Pick<FileCoverageData, 's' | 'f' | 'b'>;

/**
 * Serialise the maps of a file's coverage. Coverage with the same serialised
 * maps can be merged by adding up the counters, without matching statements,
 * functions, and branches by location.
 *
 * @param fileCoverage - The coverage of a file.
 * @returns The serialised maps.
 */
export function serialiseMaps(fileCoverage: FileCoverageData): string {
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
export function deserialiseCoverage(
  file: string,
  maps: string,
  counters: Counters,
): FileCoverageData {
  const [statementMap, fnMap, branchMap] = JSON.parse(maps) as [
    Maps['statementMap'],
    Maps['fnMap'],
    Maps['branchMap'],
  ];

  return { path: file, statementMap, fnMap, branchMap, ...counters };
}

/**
 * Hash serialised maps.
 *
 * @param maps - The serialised maps, from `serialiseMaps`.
 * @returns The hash.
 */
export function hashMaps(maps: string): string {
  return createHash('sha1').update(maps).digest('hex');
}

/**
 * Add the counters of a file's coverage to existing counters. Both must be for
 * the same maps.
 *
 * @param target - The counters to add to. This is modified.
 * @param source - The counters to add.
 */
export function addCounters(target: Counters, source: Counters): void {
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
