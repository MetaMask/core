import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { getUtilsReexportPaths, parseReexports } from './utils-reexports.ts';

const names = (
  ...values: string[]
): { exportedName: string; originalName: string }[] =>
  values.map((value) => ({ exportedName: value, originalName: value }));

describe('parseReexports', () => {
  it('groups re-exported names by package', () => {
    const reexports = parseReexports(`
      export { a, b } from '@metamask/one';
      export { c } from '@metamask/two';
      export { d } from '@metamask/one';
    `);

    expect(reexports).toStrictEqual(
      new Map([
        ['@metamask/one', names('a', 'b', 'd')],
        ['@metamask/two', names('c')],
      ]),
    );
  });

  it('includes type-only re-exports', () => {
    const reexports = parseReexports(`
      export type { A } from '@metamask/one';
      export { type B, c } from '@metamask/one';
    `);

    expect(reexports.get('@metamask/one')).toStrictEqual(names('A', 'B', 'c'));
  });

  it('reports both the exported and the original name of an alias', () => {
    const reexports = parseReexports(`
      export type { A as B } from '@metamask/one';
    `);

    expect(reexports.get('@metamask/one')).toStrictEqual([
      { exportedName: 'B', originalName: 'A' },
    ]);
  });

  it('ignores relative re-exports, star re-exports and local exports', () => {
    const reexports = parseReexports(`
      export * from './local.js';
      export { a } from './local.js';
      export type * from './types.js';
      export * from '@metamask/one';
      export const b = 1;
    `);

    expect(reexports.size).toBe(0);
  });

  it('ignores re-exports from packages outside of @metamask', () => {
    const reexports = parseReexports(`export { a } from 'other-package';`);

    expect(reexports.size).toBe(0);
  });
});

describe('getUtilsReexportPaths', () => {
  /**
   * Create a temporary `@metamask/utils` directory.
   *
   * @param files - The contents of `src/index.ts` and `src/node.ts`. A file
   * that is `undefined` is not created.
   * @returns The directory.
   */
  function createUtilsDirectory(files: {
    index?: string;
    node?: string;
  }): string {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'utils-'));
    fs.mkdirSync(path.join(directory, 'src'));
    if (files.index !== undefined) {
      fs.writeFileSync(path.join(directory, 'src', 'index.ts'), files.index);
    }
    if (files.node !== undefined) {
      fs.writeFileSync(path.join(directory, 'src', 'node.ts'), files.node);
    }
    return directory;
  }

  it('restricts the re-exports of index.ts and node.ts by name', () => {
    const directory = createUtilsDirectory({
      index: `
        export * from './local.js';
        export { b, a } from '@metamask/one';
        export type { C } from '@metamask/two';
      `,
      node: `
        export * from './index.js';
        export { d } from '@metamask/three';
      `,
    });

    expect(getUtilsReexportPaths(directory)).toStrictEqual([
      {
        name: '@metamask/utils',
        importNames: ['a', 'b'],
        message:
          'Import this from `@metamask/one` instead of `@metamask/utils`.',
      },
      {
        name: '@metamask/utils',
        importNames: ['C'],
        message:
          'Import this from `@metamask/two` instead of `@metamask/utils`.',
      },
      // `@metamask/utils/node` also exports everything from the main entry
      // point.
      {
        name: '@metamask/utils/node',
        importNames: ['a', 'b'],
        message:
          'Import this from `@metamask/one` instead of `@metamask/utils/node`.',
      },
      {
        name: '@metamask/utils/node',
        importNames: ['C'],
        message:
          'Import this from `@metamask/two` instead of `@metamask/utils/node`.',
      },
      {
        name: '@metamask/utils/node',
        importNames: ['d'],
        message:
          'Import this from `@metamask/three` instead of `@metamask/utils/node`.',
      },
    ]);
  });

  it('points the message of a renamed re-export to the original name', () => {
    const directory = createUtilsDirectory({
      index: `
        export type { A, A as B } from '@metamask/one';
      `,
      node: '',
    });

    expect(getUtilsReexportPaths(directory).slice(0, 2)).toStrictEqual([
      {
        name: '@metamask/utils',
        importNames: ['A'],
        message:
          'Import this from `@metamask/one` instead of `@metamask/utils`.',
      },
      {
        name: '@metamask/utils',
        importNames: ['B'],
        message:
          'Import `A` from `@metamask/one` instead of `B` from `@metamask/utils`.',
      },
    ]);
  });

  it('returns no paths when there are no re-exports left', () => {
    const directory = createUtilsDirectory({ index: '', node: '' });

    expect(getUtilsReexportPaths(directory)).toStrictEqual([]);
  });

  it('returns no paths for files that do not exist', () => {
    const directory = createUtilsDirectory({});

    expect(getUtilsReexportPaths(directory)).toStrictEqual([]);
  });
});
