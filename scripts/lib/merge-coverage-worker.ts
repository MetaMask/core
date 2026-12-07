import { readFile } from 'node:fs/promises';
import { parentPort, workerData } from 'node:worker_threads';

import type { FileCoverages } from './coverage-shard.ts';
import { addCounters, hashMaps, serialiseMaps } from './file-coverage.ts';
import type { Counters } from './file-coverage.ts';

/**
 * The data passed to the worker.
 */
export type WorkerData = {
  /** The paths of the coverage files to read. */
  filePaths: string[];
};

/**
 * The coverage of files that have the same maps.
 */
export type Variant = {
  /** The serialised maps. */
  maps: string;

  /** The summed counters. */
  counters: Counters;
};

/**
 * The message posted back by the worker: the variants of each file, by the hash
 * of their maps.
 */
export type WorkerResult = Record<string, Record<string, Variant>>;

/**
 * The worker of `readCoverage`. It reads and parses a share of the coverage
 * files, which is the slow part and blocks the thread, and posts back the
 * merged coverage.
 *
 * The maps of a file are posted back as a serialised string, because copying a
 * string to the main thread is much cheaper than copying the objects, and the
 * main thread only has to parse them once for every variant.
 */
const { filePaths } = workerData as WorkerData;

const result: WorkerResult = {};

for (const filePath of filePaths) {
  const content = await readFile(filePath, 'utf8');
  const coverage = JSON.parse(content) as FileCoverages;

  for (const [file, fileCoverage] of Object.entries(coverage)) {
    const maps = serialiseMaps(fileCoverage);
    const hash = hashMaps(maps);

    result[file] ??= {};
    const fileVariants = result[file];
    const existing = fileVariants[hash];
    if (existing) {
      addCounters(existing.counters, fileCoverage);
    } else {
      fileVariants[hash] = {
        maps,
        counters: { s: fileCoverage.s, f: fileCoverage.f, b: fileCoverage.b },
      };
    }
  }
}

parentPort?.postMessage(result);
