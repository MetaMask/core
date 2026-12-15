import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { getUtilsReexportPaths, parseReexports } from './utils-reexports.ts';

describe('parseReexports', () => {
  it('groups re-exported names by package', () => {
    const reexports = parseReexports(`
      export { a, b } from '@metamask/one';
      export { c } from '@metamask/two';
      export { d } from '@metamask/one';
    `);

    expect(reexports).toStrictEqual(
      new Map([
        ['@metamask/one', ['a', 'b', 'd']],
        ['@metamask/two', ['c']],
      ]),
    );
  });

  it('includes type-only re-exports', () => {
    const reexports = parseReexports(`
      export type { A } from '@metamask/one';
      export { type B, c } from '@metamask/one';
    `);

    expect(reexports.get('@metamask/one')).toStrictEqual(['A', 'B', 'c']);
  });

  it('reports an alias under the name consumers import', () => {
    const reexports = parseReexports(`
      export type { A, A as B } from '@metamask/one';
    `);

    expect(reexports.get('@metamask/one')).toStrictEqual(['A', 'B']);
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
  it('builds restricted paths from the re-exports of index.ts and node.ts', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'utils-'));
    fs.mkdirSync(path.join(directory, 'src'));
    fs.writeFileSync(
      path.join(directory, 'src', 'index.ts'),
      `
        export * from './local.js';
        export { b, a } from '@metamask/one';
        export type { C } from '@metamask/two';
      `,
    );
    fs.writeFileSync(
      path.join(directory, 'src', 'node.ts'),
      `export { d } from '@metamask/three';`,
    );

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
      {
        name: '@metamask/utils/node',
        message:
          'Import from `@metamask/three` instead of `@metamask/utils/node`.',
      },
    ]);
  });

  it('returns no paths when there are no re-exports left', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'utils-'));
    fs.mkdirSync(path.join(directory, 'src'));
    fs.writeFileSync(path.join(directory, 'src', 'index.ts'), '');
    fs.writeFileSync(path.join(directory, 'src', 'node.ts'), '');

    expect(getUtilsReexportPaths(directory)).toStrictEqual([]);
  });
});
