import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { extractTestedCoverage } from './lib/coverage-shard.ts';
import type { FileCoverages } from './lib/coverage-shard.ts';

/**
 * Reduce the coverage of a test shard to what is needed to merge the coverage
 * of all shards (see `extractTestedCoverage`), so only that has to be uploaded.
 *
 * Usage: `extract-coverage.ts <coverage-final.json> <output.json>`.
 */

const [input, output] = process.argv.slice(2);

if (!input || !output) {
  throw new Error(
    'Usage: extract-coverage.ts <coverage-final.json> <output.json>',
  );
}

const coverage = JSON.parse(await readFile(input, 'utf8')) as FileCoverages;
const extracted = extractTestedCoverage(coverage);

await mkdir(path.dirname(output), { recursive: true });
await writeFile(output, JSON.stringify(extracted));

console.log(
  `Kept the coverage of ${Object.keys(extracted).length} of ${Object.keys(coverage).length} files.`,
);
