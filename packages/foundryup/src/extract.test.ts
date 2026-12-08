import nock from 'nock';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { create, WriteEntry } from 'tar';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';

import { extractFrom } from './extract.js';
import { Binary } from './types.js';

describe('extractFrom tar.gz', () => {
  const url = new URL('https://example.com/foundry.tar.gz');
  const failedUrl = new URL('/unavailable.tar.gz', url);
  const forge = randomBytes(3 * 1024 * 1024);
  const cast = Buffer.from('cast');
  const checksums = {
    algorithm: 'sha256',
    binaries: {
      [Binary.Forge]: createHash('sha256').update(forge).digest('hex'),
      [Binary.Cast]: createHash('sha256').update(cast).digest('hex'),
      [Binary.Anvil]: '',
      [Binary.Chisel]: '',
    },
  };
  let tempDir: string;
  let dest: string;

  beforeAll(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'foundryup-'));
    dest = join(tempDir, 'installed');
    await create(
      { cwd: tempDir, file: join(tempDir, 'foundry.tar.gz'), gzip: true },
      [
        new WriteEntry({ path: Binary.Forge, mode: 0o755 }, forge),
        new WriteEntry({ path: Binary.Cast, mode: 0o755 }, cast),
        new WriteEntry({ path: Binary.Anvil }, 'unrequested'),
      ],
    );
  });

  beforeEach(() => {
    nock(url.origin)
      .get(url.pathname)
      .reply(200, () => createReadStream(join(tempDir, 'foundry.tar.gz')))
      .get(failedUrl.pathname)
      .reply(503);
  });

  afterEach(() => rm(dest, { recursive: true, force: true }));
  afterAll(() => rm(tempDir, { recursive: true, force: true }));

  it.each([
    { mode: 'without checksums', verification: null },
    { mode: 'with checksums', verification: checksums },
  ])('extracts only requested binaries $mode', async ({ verification }) => {
    const paths = await extractFrom(
      url,
      [Binary.Forge, Binary.Cast],
      dest,
      verification,
    );

    expect(paths.sort()).toStrictEqual([
      join(dest, Binary.Cast),
      join(dest, Binary.Forge),
    ]);
    expect((await readdir(dest)).sort()).toStrictEqual([
      Binary.Cast,
      Binary.Forge,
    ]);
    expect(await readFile(join(dest, Binary.Forge))).toStrictEqual(forge);
    expect(await readFile(join(dest, Binary.Cast))).toStrictEqual(cast);
  });

  it.each([
    {
      archive: url,
      verification: {
        ...checksums,
        binaries: { ...checksums.binaries, [Binary.Forge]: 'wrong checksum' },
      },
      error: 'checksum mismatch for forge',
    },
    { archive: failedUrl, verification: null, error: 'Status Code: 503' },
  ])('cleans up after $error', async ({ archive, verification, error }) => {
    await expect(
      extractFrom(archive, [Binary.Forge], dest, verification),
    ).rejects.toThrow(error);

    expect(await readdir(tempDir)).toStrictEqual(['foundry.tar.gz']);
  });
});
