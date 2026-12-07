import { createCoverageMap } from '@vitest/istanbul-lib-coverage';
import type { CoverageMapData } from '@vitest/istanbul-lib-coverage';
import { parse } from 'flatted';
import { readFile } from 'node:fs/promises';
import { parentPort, workerData } from 'node:worker_threads';

/**
 * The worker of `readCoverage`. It reads and parses a share of the blob
 * reports, which is the slow part and blocks the thread, and posts back the
 * merged coverage of those blobs.
 *
 * The worker data is the list of blob paths.
 */
const coverageMap = createCoverageMap({});

for (const filePath of workerData as string[]) {
  const content = await readFile(filePath, 'utf8');

  // The blob is `[version, files, errors, coverage, ...]`.
  const [, , , coverage] = parse(content) as [
    unknown,
    unknown,
    unknown,
    CoverageMapData | undefined,
  ];

  if (coverage) {
    coverageMap.merge(coverage);
  }
}

// `CoverageMap.toJSON()` returns `FileCoverage` instances, which lose their
// shape when posted to the main thread, so send the plain data of each file.
parentPort?.postMessage(
  Object.fromEntries(
    coverageMap
      .files()
      .map((file) => [file, coverageMap.fileCoverageFor(file).toJSON()]),
  ),
);
