import { createCoverageMap } from '@vitest/istanbul-lib-coverage';
import type {
  CoverageSummaryData,
  FileCoverageData,
} from '@vitest/istanbul-lib-coverage';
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
 * @param firstLine - The line of the first statement. The second statement is
 * on the next line.
 * @returns The file coverage.
 */
function createFileCoverage(
  file: string,
  counts: [number, number],
  firstLine = 1,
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
    statementMap: { 0: location(firstLine), 1: location(firstLine + 1) },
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

/**
 * Create a directory with coverage files.
 *
 * @param coverages - The coverage of each file, by the name of the coverage
 * file.
 * @returns The path of the directory.
 */
async function createCoverageDirectory(
  coverages: Record<string, Record<string, FileCoverageData>>,
): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'merge-coverage-'));

  for (const [name, coverage] of Object.entries(coverages)) {
    await writeFile(
      path.join(directory, `${name}.json`),
      JSON.stringify(coverage),
    );
  }

  return directory;
}

describe('readCoverage', () => {
  it('adds up the coverage of all files', async () => {
    const file = '/root/packages/foo/src/index.ts';
    const directory = await createCoverageDirectory({
      a: { [file]: createFileCoverage(file, [1, 0]) },
      b: { [file]: createFileCoverage(file, [0, 2]) },
    });

    const coverageMap = await readCoverage(directory);

    expect(coverageMap.fileCoverageFor(file).s).toStrictEqual({ 0: 1, 1: 2 });
  });

  it('adds up the counters of many files over multiple workers', async () => {
    const file = '/root/packages/foo/src/index.ts';
    const directory = await createCoverageDirectory(
      Object.fromEntries(
        ['a', 'b', 'c', 'd', 'e'].map((name) => [
          name,
          { [file]: createFileCoverage(file, [1, 2]) },
        ]),
      ),
    );

    const coverageMap = await readCoverage(directory, 2);

    expect(coverageMap.fileCoverageFor(file).s).toStrictEqual({ 0: 5, 1: 10 });
  });

  it('keeps files that are only in some of the files', async () => {
    const foo = '/root/packages/foo/src/foo.ts';
    const bar = '/root/packages/foo/src/bar.ts';
    const directory = await createCoverageDirectory({
      a: { [foo]: createFileCoverage(foo, [1, 1]) },
      b: { [bar]: createFileCoverage(bar, [0, 0]) },
    });

    const coverageMap = await readCoverage(directory);

    expect(coverageMap.files().sort()).toStrictEqual([bar, foo]);
  });

  it('merges files with different maps by location', async () => {
    const file = '/root/packages/foo/src/index.ts';
    const other = '/root/packages/foo/src/other.ts';

    // The second file has different statements for the same file.
    const directory = await createCoverageDirectory({
      a: { [file]: createFileCoverage(file, [1, 0]) },
      b: {
        [file]: createFileCoverage(file, [3, 4], 10),
        [other]: createFileCoverage(other, [1, 1]),
      },
    });

    const coverageMap = await readCoverage(directory);
    const summary = coverageMap.fileCoverageFor(file).toSummary().toJSON();

    expect(summary.statements).toMatchObject({ total: 4, covered: 3 });
    expect(
      coverageMap.fileCoverageFor(other).toSummary().statements,
    ).toMatchObject({
      total: 2,
      covered: 2,
    });
  });

  it('ignores coverage files without files', async () => {
    const directory = await createCoverageDirectory({ a: {} });

    const coverageMap = await readCoverage(directory);

    expect(coverageMap.files()).toStrictEqual([]);
  });

  it('throws if there are no coverage files', async () => {
    const directory = await createCoverageDirectory({});

    await expect(readCoverage(directory)).rejects.toThrow(
      'No coverage files found',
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
