import type { FileCoverageData } from '@vitest/istanbul-lib-coverage';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Reduce the coverage of a test shard to what is needed to merge the coverage
 * of all shards, so only that has to be uploaded.
 *
 * A shard reports the files that its tests loaded, but many of those did not
 * run (nothing was called), which does not add anything to the merged
 * coverage. So this only keeps the files that ran. Files that no shard tests
 * are still counted as uncovered, because a separate job reports the (zero)
 * coverage of every file.
 *
 * Usage: `extract-coverage.ts <coverage-final.json> <output.json>`.
 */

const [input, output] = process.argv.slice(2);

if (!input || !output) {
  throw new Error(
    'Usage: extract-coverage.ts <coverage-final.json> <output.json>',
  );
}

const coverage = JSON.parse(await readFile(input, 'utf8')) as Record<
  string,
  FileCoverageData
>;

const extracted = Object.fromEntries(
  Object.entries(coverage).filter(
    ([, { s, f, b }]) =>
      Object.values(s).some((count) => count > 0) ||
      Object.values(f).some((count) => count > 0) ||
      Object.values(b).some((counts) => counts.some((count) => count > 0)),
  ),
);

await mkdir(path.dirname(output), { recursive: true });
await writeFile(output, JSON.stringify(extracted));

console.log(
  `Kept the coverage of ${Object.keys(extracted).length} of ${Object.keys(coverage).length} files.`,
);
