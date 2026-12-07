import type { FileCoverageData } from '@vitest/istanbul-lib-coverage';
import { describe, expect, it } from 'vitest';

import { extractTestedCoverage, hasHits } from './coverage-shard.ts';

/**
 * Create the coverage of a file, with one statement, function, and branch.
 *
 * @param file - The path of the file.
 * @param counts - The counts of the statement, function, and branch.
 * @param counts.statement - How many times the statement ran.
 * @param counts.fn - How many times the function ran.
 * @param counts.branch - How many times the branch ran.
 * @returns The file coverage.
 */
function createFileCoverage(
  file: string,
  { statement = 0, fn = 0, branch = 0 } = {},
): FileCoverageData {
  const location = {
    start: { line: 1, column: 0 },
    end: { line: 1, column: 1 },
  };

  return {
    path: file,
    statementMap: { 0: location },
    fnMap: { 0: { name: 'fn', decl: location, loc: location, line: 1 } },
    branchMap: {
      0: { loc: location, type: 'if', locations: [location], line: 1 },
    },
    s: { 0: statement },
    f: { 0: fn },
    b: { 0: [branch] },
  };
}

describe('hasHits', () => {
  it('returns false if nothing ran', () => {
    expect(hasHits(createFileCoverage('/a.ts'))).toBe(false);
  });

  it.each([{ statement: 1 }, { fn: 1 }, { branch: 1 }])(
    'returns true if %o ran',
    (counts) => {
      expect(hasHits(createFileCoverage('/a.ts', counts))).toBe(true);
    },
  );
});

describe('extractTestedCoverage', () => {
  it('keeps the files that ran', () => {
    const coverage = {
      '/a.ts': createFileCoverage('/a.ts', { statement: 1 }),
      '/b.ts': createFileCoverage('/b.ts'),
      '/c.ts': createFileCoverage('/c.ts', { fn: 2 }),
    };

    expect(Object.keys(extractTestedCoverage(coverage))).toStrictEqual([
      '/a.ts',
      '/c.ts',
    ]);
  });

  it('returns nothing if no file ran', () => {
    const coverage = { '/a.ts': createFileCoverage('/a.ts') };

    expect(extractTestedCoverage(coverage)).toStrictEqual({});
  });
});
