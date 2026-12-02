import nock from 'nock';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { create } from 'tar';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { extractFrom } from './extract.js';
import { Binary } from './types.js';

describe('extractFrom tar.gz', () => {
  const url = new URL('https://example.com/foundry.tar.gz');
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

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'foundryup-'));
    dest = join(tempDir, 'installed');
    const archive = join(tempDir, 'foundry.tar.gz');
    await Promise.all([
      writeFile(join(tempDir, Binary.Forge), forge, { mode: 0o755 }),
      writeFile(join(tempDir, Binary.Cast), cast, { mode: 0o755 }),
      writeFile(join(tempDir, Binary.Anvil), 'unrequested'),
    ]);
    await create({ cwd: tempDir, file: archive, gzip: true }, [
      Binary.Forge,
      Binary.Cast,
      Binary.Anvil,
    ]);
    nock(url.origin)
      .get(url.pathname)
      .reply(200, () => createReadStream(archive));
  });

  afterEach(async () => {
    nock.cleanAll();
    await rm(tempDir, { recursive: true, force: true });
  });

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

  it('cleans up a download that fails verification', async () => {
    const mismatchedChecksums = {
      ...checksums,
      binaries: {
        ...checksums.binaries,
        [Binary.Forge]: 'wrong checksum',
      },
    };

    await expect(
      extractFrom(url, [Binary.Forge], dest, mismatchedChecksums),
    ).rejects.toThrow('checksum mismatch for forge');

    const files = await readdir(tempDir);
    expect(files).not.toContain('installed');
    expect(files).not.toContain('installed.downloading');
  });

  it('cleans up after an HTTP download error', async () => {
    const failedUrl = new URL('/unavailable.tar.gz', url);
    nock(failedUrl.origin).get(failedUrl.pathname).reply(503);

    await expect(
      extractFrom(failedUrl, [Binary.Forge], dest, null),
    ).rejects.toThrow('Status Code: 503');

    const files = await readdir(tempDir);
    expect(files).not.toContain('installed');
    expect(files).not.toContain('installed.downloading');
  });
});
