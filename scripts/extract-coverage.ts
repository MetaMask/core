import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { extractTestedCoverage } from './lib/coverage-shard.ts';
import type { FileCoverages } from './lib/coverage-shard.ts';

/**
 * Reduce the coverage of a test shard to what is needed to merge the coverage
 * of all shards (see `extractTestedCoverage`), so only that has to be uploaded.
 *
 * Usage: `extract-coverage.ts <coverage-final.json> <output.json>`. Set `SHARD`
 * to the 1-based index of the shard, and `SHARD_COUNT` to the number of shards.
 */

const [input, output] = process.argv.slice(2);
const shard = Number(process.env.SHARD);
const shardCount = Number(process.env.SHARD_COUNT);

if (!input || !output || !Number.isInteger(shard) || !shardCount) {
  throw new Error(
    'Usage: extract-coverage.ts <coverage-final.json> <output.json>, with `SHARD` and `SHARD_COUNT` set.',
  );
}

const coverage = JSON.parse(await readFile(input, 'utf8')) as FileCoverages;
const extracted = extractTestedCoverage(coverage, shard, shardCount);

await mkdir(path.dirname(output), { recursive: true });
await writeFile(output, JSON.stringify(extracted));

console.log(
  `Kept the coverage of ${Object.keys(extracted).length} of ${Object.keys(coverage).length} files.`,
);
