import { createCoverageMap } from '@vitest/istanbul-lib-coverage';
import type {
  CoverageSummaryData,
  FileCoverageData,
} from '@vitest/istanbul-lib-coverage';
import { stringify } from 'flatted';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  checkSummary,
  checkThresholds,
  readCoverage,
} from './merge-coverage.ts';

/**
 * Create the coverage of a file with two statements.
 *
 * @param file - The absolute path of the file.
 * @param counts - How many times each of the two statements ran.
 * @returns The file coverage.
 */
function createFileCoverage(
  file: string,
  counts: [number, number],
): FileCoverageData {
  // The locations must differ, because Istanbul merges statements that have
  // the same location.
  const location = (
    line: number,
  ): FileCoverageData['statementMap'][string] => ({
    start: { line, column: 0 },
    end: { line, column: 1 },
  });

  return {
    path: file,
    statementMap: { 0: location(1), 1: location(2) },
    fnMap: {},
    branchMap: {},
    s: { 0: counts[0], 1: counts[1] },
    f: {},
    b: {},
  };
}

/**
 * Create a summary with only statements.
 *
 * @param total - The number of statements.
 * @param covered - The number of covered statements.
 * @returns The summary.
 */
function createSummary(total: number, covered: number): CoverageSummaryData {
  const empty = { total: 0, covered: 0, skipped: 0, pct: 100 } as const;
  return {
    statements: { total, covered, skipped: 0, pct: (covered / total) * 100 },
    branches: empty,
    functions: empty,
    lines: empty,
  };
}

describe('readCoverage', () => {
  it('adds up the coverage of all blobs', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'merge-coverage-'));
    const file = '/root/packages/foo/src/index.ts';

    await writeFile(
      path.join(directory, 'a.json'),
      stringify([
        '5.0.0',
        [],
        [],
        { [file]: createFileCoverage(file, [1, 0]) },
        0,
        {},
      ]),
    );
    await writeFile(
      path.join(directory, 'b.json'),
      stringify([
        '5.0.0',
        [],
        [],
        { [file]: createFileCoverage(file, [0, 2]) },
        0,
        {},
      ]),
    );

    const coverageMap = await readCoverage(directory);

    expect(coverageMap.fileCoverageFor(file).s).toStrictEqual({ 0: 1, 1: 2 });
  });

  it('throws if there are no blobs', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'merge-coverage-'));

    await expect(readCoverage(directory)).rejects.toThrow(
      'No blob reports found',
    );
  });
});

describe('checkSummary', () => {
  it('accepts coverage that meets the thresholds', () => {
    expect(
      checkSummary('foo', createSummary(4, 4), { statements: 100 }),
    ).toStrictEqual([]);
  });

  it('rejects a percentage below a positive threshold', () => {
    expect(
      checkSummary('foo', createSummary(4, 3), { statements: 100 }),
    ).toStrictEqual([
      'Coverage for statements (75%) does not meet "foo" threshold (100%)',
    ]);
  });

  it('rejects too many uncovered items for a negative threshold', () => {
    expect(
      checkSummary('foo', createSummary(4, 1), { statements: -2 }),
    ).toStrictEqual(['Uncovered statements (3) exceed "foo" threshold (2)']);
    expect(
      checkSummary('foo', createSummary(4, 2), { statements: -2 }),
    ).toStrictEqual([]);
  });

  it('ignores metrics without a numeric threshold', () => {
    expect(checkSummary('foo', createSummary(4, 0), {})).toStrictEqual([]);
  });
});

describe('checkThresholds', () => {
  it('only checks the files that match the glob', () => {
    const covered = '/root/packages/foo/src/a.ts';
    const uncovered = '/root/packages/bar/src/b.ts';
    const coverageMap = createCoverageMap({
      [covered]: createFileCoverage(covered, [1, 1]),
      [uncovered]: createFileCoverage(uncovered, [0, 0]),
    });

    const errors = checkThresholds(
      coverageMap,
      {
        'packages/foo/src/**': { statements: 100 },
        'packages/bar/src/**': { statements: 100 },
      },
      '/root',
    );

    expect(errors).toStrictEqual([
      'Coverage for statements (0%) does not meet "packages/bar/src/**" threshold (100%)',
    ]);
  });
});
