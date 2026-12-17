import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const packageRoot = resolve(import.meta.dirname, '..', '..', '..');

/**
 * Read a file in this package as text.
 *
 * @param path - Path relative to the package root.
 * @returns The file contents.
 */
async function readPackageFile(path: string): Promise<string> {
  return await readFile(join(packageRoot, path), 'utf8');
}

/**
 * Read a `NAME="value"` assignment from build-wasm.sh.
 *
 * @param script - The script source.
 * @param name - The variable name.
 * @returns The assigned value.
 */
function shellPin(script: string, name: string): string | undefined {
  return new RegExp(`^${name}="([^"]+)"$`, 'mu').exec(script)?.[1];
}

/**
 * Read a `const NAME = 'value';` assignment from nodeWasmBridge.ts.
 *
 * @param source - The module source.
 * @param name - The constant name.
 * @returns The assigned value.
 */
function bridgePin(source: string, name: string): string | undefined {
  return new RegExp(`const ${name} =\\s*'([0-9a-f]{64})';`, 'u').exec(
    source,
  )?.[1];
}

describe('Lighter E2E signer pins', () => {
  it('pins the same artifact in the builder, the bridge and the provenance doc', async () => {
    const [script, bridge, provenance] = await Promise.all([
      readPackageFile('tests/e2e/lighter/build-wasm.sh'),
      readPackageFile('tests/e2e/lighter/nodeWasmBridge.ts'),
      readPackageFile('docs/venues/lighter/signer-provenance.md'),
    ]);

    const pins = {
      release: shellPin(script, 'LIGHTER_GO_RELEASE'),
      commit: shellPin(script, 'LIGHTER_GO_COMMIT'),
      sourceTree: shellPin(script, 'SOURCE_TREE_SHA256'),
      goToolchain: shellPin(script, 'GO_TOOLCHAIN'),
      wasm: shellPin(script, 'WASM_SHA256'),
      runtime: shellPin(script, 'RUNTIME_SHA256'),
    };

    expect(pins).toStrictEqual({
      release: 'v1.0.16',
      commit: 'b1223ce99731ece71137cfaa21c210a8f38e31f0',
      sourceTree:
        'a915f1f5b8b87ffb51e55c65d9911f5d34a5ef87ac8a6ec12bd3aa63861ebc00',
      goToolchain: 'go1.26.8',
      wasm: 'a079dffac5af1752e301f62a369c62a2bb76c5afe10205277fb8b3fdb6977c64',
      runtime:
        '0c949f4996f9a89698e4b5c586de32249c3b69b7baadb64d220073cc04acba14',
    });
    expect(bridgePin(bridge, 'WASM_SHA256')).toBe(pins.wasm);
    expect(bridgePin(bridge, 'RUNTIME_SHA256')).toBe(pins.runtime);
    for (const pin of Object.values(pins)) {
      expect(provenance).toContain(`\`${pin}\``);
    }
  });
});
