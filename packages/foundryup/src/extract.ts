import { ok } from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { rename, mkdir, rm } from 'node:fs/promises';
import { Agent as HttpAgent } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';
import { join, basename, extname, relative } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { TransformStream as WebTransformStream } from 'node:stream/web';
import { createGunzip } from 'node:zlib';
import { codecStream, extract as extractTar, zlibCodecs } from 'tar';
import { Open } from 'unzipper';
import type { Source, Entry } from 'unzipper';

import { startDownload } from './download.js';
import { Extension } from './types.js';
import type { Binary } from './types.js';
import { say } from './utils.js';

const TAR_INITIAL_BATCH_SIZE = 256 * 1024;
const TAR_INPUT_BATCH_SIZE = 2 * 1024 * 1024;
const TAR_DOWNLOAD_HIGH_WATER_MARK = 1024 * 1024;
const GZIP_OUTPUT_CHUNK_SIZE = 1024 * 1024;
// Keep tar's pull-based codecStream: gzip output follows reader demand, and
// tar checks its decompression ratio before passing each output chunk to extraction.
const foundryTarCodecs = zlibCodecs()
  .filter(({ name }) => name === 'gzip')
  .map((codec) => ({
    ...codec,
    decompress: (): ReturnType<typeof codecStream> =>
      codecStream(createGunzip({ chunkSize: GZIP_OUTPUT_CHUNK_SIZE })),
  }));

/**
 * Batch small download chunks to reduce the number of gzip worker jobs.
 *
 * @param input - The downloaded archive chunks.
 * @yields The batched archive chunks.
 */
async function* batchTarInput(
  input: AsyncIterable<Uint8Array>,
): AsyncGenerator<Uint8Array> {
  let pending: Buffer | undefined;
  let used = 0;
  let batchSize = TAR_INITIAL_BATCH_SIZE;
  for await (const chunk of input) {
    if (pending && used + chunk.length > batchSize) {
      yield pending.subarray(0, used);
      pending = undefined;
      used = 0;
      batchSize = TAR_INPUT_BATCH_SIZE;
    }
    if (chunk.length >= batchSize) {
      yield chunk;
      batchSize = TAR_INPUT_BATCH_SIZE;
    } else {
      pending ??= Buffer.allocUnsafe(batchSize);
      pending.set(chunk, used);
      used += chunk.length;
    }
  }
  if (pending) {
    yield pending.subarray(0, used);
  }
}

/**
 * Extracts the binaries from the given URL and writes them to the destination.
 *
 * @param url - The URL of the archive to extract the binaries from
 * @param binaries - The list of binaries to extract
 * @param dir - The destination directory
 * @param checksums - The checksums to verify the binaries against
 * @returns The list of binaries extracted
 */

/**
 * Extracts the binaries from the given URL and writes them to the destination.
 *
 * @param url - The URL of the archive to extract the binaries from
 * @param binaries - The list of binaries to extract
 * @param dir - The destination directory
 * @param checksums - The checksums to verify the binaries against
 * @returns The list of binaries extracted
 */
export async function extractFrom(
  url: URL,
  binaries: Binary[],
  dir: string,
  checksums: { algorithm: string; binaries: Record<Binary, string> } | null,
) {
  const extract = url.pathname.toLowerCase().endsWith(Extension.Tar)
    ? extractFromTar
    : extractFromZip;
  // write all files to a temporary directory first, then rename to the final
  // destination to avoid accidental partial extraction. We don't use
  // `os.tmpdir` for this because `rename` will fail if the directories are on
  // different file systems.
  const tempDir = `${dir}.downloading`;
  const rmOpts = { recursive: true, maxRetries: 3, force: true };
  try {
    // clean up any previous in-progress downloads
    await rm(tempDir, rmOpts);
    // make the temporary directory to extract the binaries to
    await mkdir(tempDir, { recursive: true });
    const downloads = await extract(
      url,
      binaries,
      tempDir,
      checksums?.algorithm,
    );
    ok(downloads.length === binaries.length, 'Failed to extract all binaries');

    const paths: string[] = [];
    for (const { path, binary, checksum } of downloads) {
      if (checksums) {
        say(`verifying checksum for ${binary}`);
        const expected = checksums.binaries[binary];
        if (checksum === expected) {
          say(`checksum verified for ${binary}`);
        } else {
          throw new Error(
            `checksum mismatch for ${binary}, expected ${expected}, got ${checksum}`,
          );
        }
      }
      // add the *final* path to the list of binaries
      paths.push(join(dir, relative(tempDir, path)));
    }

    // this directory shouldn't exist, but if two simultaneous `yarn foundryup`
    // processes are running, it might. Last process wins, so we remove other
    // `dir`s just in case.
    await rm(dir, rmOpts);
    // everything has been extracted; move the files to their final destination
    await rename(tempDir, dir);
    // return the list of extracted binaries
    return paths;
  } catch (error) {
    // if things fail for any reason try to clean up a bit. it is very important
    // to not leave `dir` behind, as its existence is a signal that the binaries
    // are installed.
    const rmErrors = (
      await Promise.allSettled([rm(tempDir, rmOpts), rm(dir, rmOpts)])
    )
      .filter((r) => r.status === 'rejected')
      .map((r) => r.reason);

    // if we failed to clean up, create an aggregate error message
    if (rmErrors.length) {
      throw new AggregateError(
        [error, ...rmErrors],
        'This is a bug; you should report it.',
      );
    }
    throw error;
  }
}
/**
 * Extracts the binaries from a tar archive.
 *
 * @param url - The URL of the archive to extract the binaries from
 * @param binaries - The list of binaries to extract
 * @param dir - The destination directory
 * @param checksumAlgorithm - The checksum algorithm to use
 * @returns The list of binaries extracted
 */

/**
 * Extracts the binaries from a tar archive.
 *
 * @param url - The URL of the archive to extract the binaries from
 * @param binaries - The list of binaries to extract
 * @param dir - The destination directory
 * @param checksumAlgorithm - The checksum algorithm to use
 * @returns The list of binaries extracted
 */
async function extractFromTar(
  url: URL,
  binaries: Binary[],
  dir: string,
  checksumAlgorithm?: string,
) {
  const downloads: {
    path: string;
    binary: Binary;
    checksum?: string;
  }[] = [];
  await extractTar(
    {
      codecs: foundryTarCodecs,
      cwd: dir,
      input: batchTarInput(
        startDownload(url, {
          streamHighWaterMark: TAR_DOWNLOAD_HIGH_WATER_MARK,
        }),
      ),
      transform: (entry) => {
        const { absolute: path } = entry;
        const binary = entry.path as Binary;
        if (!path) {
          throw new Error('Missing absolute path for entry');
        }

        let transform: WebTransformStream<Uint8Array, Uint8Array> | undefined;
        if (checksumAlgorithm) {
          const hash = createHash(checksumAlgorithm);
          transform = new WebTransformStream(
            {
              transform(chunk, controller): void {
                hash.update(chunk);
                controller.enqueue(chunk);
              },
              flush(): void {
                downloads.push({ path, binary, checksum: hash.digest('hex') });
              },
            },
            undefined,
            { highWaterMark: 1 },
          );
        } else {
          downloads.push({ path, binary });
        }
        return transform as unknown as ReturnType<
          NonNullable<Parameters<typeof extractTar>[0]['transform']>
        >;
      },
    },
    binaries,
  );
  return downloads;
}
/**
 * Extracts the binaries from a zip archive.
 *
 * @param url - The URL of the archive to extract the binaries from
 * @param binaries - The list of binaries to extract
 * @param dir - The destination directory
 * @param checksumAlgorithm - The checksum algorithm to use
 * @returns The list of binaries extracted
 */
async function extractFromZip(
  url: URL,
  binaries: Binary[],
  dir: string,
  checksumAlgorithm?: string,
) {
  const agent = new (url.protocol === 'http:' ? HttpAgent : HttpsAgent)({
    keepAlive: true,
  });
  const source: Source = {
    async size() {
      const download = startDownload(url, { agent, method: 'HEAD' });
      const response = await download.response();
      const contentLength = response.headers['content-length'];
      return contentLength ? parseInt(contentLength, 10) : 0;
    },
    stream(offset: number, bytes: number) {
      const options = {
        agent,
        headers: {
          range: `bytes=${offset}-${bytes ? offset + bytes : ''}`,
        },
      };
      return startDownload(url, options);
    },
  };

  const { files } = await Open.custom(source, {});
  const filtered = files.filter(({ path }) =>
    binaries.includes(basename(path, extname(path)) as Binary),
  );
  return await Promise.all(
    filtered.map(async ({ path, stream }) => {
      const dest = join(dir, path);
      const entry = stream();
      const destStream = createWriteStream(dest);
      const binary = basename(path, extname(path)) as Binary;
      if (checksumAlgorithm) {
        const hash = createHash(checksumAlgorithm);
        const hashStream = async function* (entryStream: Entry) {
          for await (const chunk of entryStream) {
            hash.update(chunk);
            yield chunk;
          }
        };
        await pipeline(entry, hashStream, destStream);
        return {
          path: dest,
          binary,
          checksum: hash.digest('hex'),
        };
      }
      await pipeline(entry, destStream);
      return {
        path: dest,
        binary,
      };
    }),
  );
}
