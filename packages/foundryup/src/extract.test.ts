import nock from 'nock';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSync } from 'tar';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { extractFrom } from './extract.js';
import type { Binary } from './types.js';

const sha256 = (data: string): string =>
  createHash('sha256').update(data).digest('hex');

describe('extractFrom (tar.gz)', () => {
  let workDir: string;
  let archive: Buffer;
  const url = new URL('http://example.test/foundry.tar.gz');

  beforeAll(() => {
    workDir = mkdtempSync(join(tmpdir(), 'foundryup-extract-'));
    const srcDir = join(workDir, 'src');
    mkdirSync(srcDir);
    writeFileSync(join(srcDir, 'forge'), 'forge-bytes');
    writeFileSync(join(srcDir, 'cast'), 'cast-bytes');
    writeFileSync(join(srcDir, 'other'), 'not-requested');
    const archivePath = join(workDir, 'foundry.tar.gz');
    createSync({ file: archivePath, cwd: srcDir, gzip: true }, [
      'forge',
      'cast',
      'other',
    ]);
    archive = readFileSync(archivePath);
  });

  afterAll(() => {
    rmSync(workDir, { recursive: true, force: true });
  });

  it('extracts only the requested binaries and verifies checksums', async () => {
    nock(url.origin).get(url.pathname).reply(200, archive);
    const dir = join(workDir, 'with-checksums');

    const result = await extractFrom(url, ['forge', 'cast'] as Binary[], dir, {
      algorithm: 'sha256',
      binaries: {
        forge: sha256('forge-bytes'),
        cast: sha256('cast-bytes'),
      } as Record<Binary, string>,
    });

    expect(result).toHaveLength(2);
    expect(readdirSync(dir).sort()).toStrictEqual(['cast', 'forge']);
    expect(readFileSync(join(dir, 'forge'), 'utf8')).toBe('forge-bytes');
    expect(readFileSync(join(dir, 'cast'), 'utf8')).toBe('cast-bytes');
  });

  it('extracts without checksums', async () => {
    nock(url.origin).get(url.pathname).reply(200, archive);
    const dir = join(workDir, 'no-checksums');

    await extractFrom(url, ['forge'] as Binary[], dir, null);

    expect(readdirSync(dir)).toStrictEqual(['forge']);
    expect(readFileSync(join(dir, 'forge'), 'utf8')).toBe('forge-bytes');
  });

  it('rejects when a checksum does not match', async () => {
    nock(url.origin).get(url.pathname).reply(200, archive);

    await expect(
      extractFrom(url, ['forge'] as Binary[], join(workDir, 'bad-checksum'), {
        algorithm: 'sha256',
        binaries: { forge: 'wrong' } as Record<Binary, string>,
      }),
    ).rejects.toThrow(/checksum/iu);
  });

  it('rejects when the download fails', async () => {
    nock(url.origin).get(url.pathname).reply(404);

    await expect(
      extractFrom(url, ['forge'] as Binary[], join(workDir, 'not-found'), null),
    ).rejects.toThrow(/404/u);
  });

  it('rejects when a requested binary is missing from the archive', async () => {
    nock(url.origin).get(url.pathname).reply(200, archive);

    await expect(
      extractFrom(url, ['anvil'] as Binary[], join(workDir, 'missing'), null),
    ).rejects.toThrow(/Failed to extract all binaries/u);
  });
});
