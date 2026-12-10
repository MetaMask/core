/* eslint-disable id-length, no-bitwise -- a port of the reference signer, which keeps its names and bit operations */
import { keccak_256 as keccak256, shake256 } from '@noble/hashes/sha3';

/**
 * leanSPHINCS, the hash-based signature scheme of `ethereum/lean-sphincs`
 * (commit `164608fbb665`), ported from its Python reference signer
 * `evm/sphincs.py`. Its signatures verify with the reference EVM verifier
 * `evm/src/LeanSphincs.sol`.
 *
 * Parameters: hash values of 18 bytes (143 bits), a hypertree of layers of
 * heights 5, 5 and 18 (bottom first), FORS of 16 trees of height 10, WOTS+C of
 * 36 chains of length 16 with target sum 340, and 36-byte messages. Keys use
 * the standard pruning profile: the signer keeps the first 2^10 leaves of the
 * top tree.
 */

/** Bytes of a hash value. */
const N = 18;

/** Heights of the hypertree layers, bottom layer first. */
const LAYERS = [5, 5, 18] as const;

/** FORS: K trees of height A. */
const K = 16;
const A = 10;

/** WOTS+C: V chains of W positions, whose digits sum to T. */
const V = 36;
const W = 16;
const T = 340;

/** Bytes of a message. */
export const LEAN_SPHINCS_MESSAGE_LENGTH = 36;

/** Bytes of a public key: P and the root. */
export const LEAN_SPHINCS_PUBLIC_KEY_LENGTH = 2 * N;

/** Bytes of a signature. */
export const LEAN_SPHINCS_SIGNATURE_LENGTH =
  N + K * (A + 1) * N + LAYERS.reduce((sum, h) => sum + 4 + V * N + h * N, 0);

/** Bytes of the secret seed. */
const SEED_LENGTH = 32;

/** Height of the kept subtree of the top tree (the standard profile). */
const KEPT = 10;

const TAG = new TextEncoder().encode('leanSPHINCS');

/** FIPS 205's framing of a message under the parameter set's context. */
const FRAME = concat(
  new Uint8Array([0x00, 0x28]),
  new TextEncoder().encode('leanSPHINCS:n18:h5.5.18:k16a10w16v36T340'),
);

const ADRS_LENGTH = 22;

/** Expanded secret keys, keyed by seed, as signing rebuilds the kept subtree. */
const secretKeyCache = new Map<string, SecretKey>();

/** Address types. 0 to 6 are FIPS 205's. */
enum Type {
  Chain = 0,
  WotsPk = 1,
  Tree = 2,
  ForsTree = 3,
  ForsRoots = 4,
  WotsPrf = 5,
  ForsPrf = 6,
  Encoding = 7,
  Surrogate = 8,
  Keys = 9,
}

/** A leanSPHINCS secret key, with the kept part of its top tree. */
type SecretKey = {
  kept: Uint8Array[][];
  P: Uint8Array;
  prf: Uint8Array;
  root: Uint8Array;
  S: Uint8Array;
  surrogates: Uint8Array[];
};

/**
 * Generate the key pair of a 32-byte seed.
 *
 * @param seed - Secret seed.
 * @returns The 36-byte public key, P || root.
 */
export function leanSphincsKeygen(seed: Uint8Array): Uint8Array {
  const { P, root } = expandSecretKey(seed);
  return concat(P, root);
}

/**
 * Sign a 36-byte message.
 *
 * @param seed - Secret seed.
 * @param message - Message.
 * @returns Signature.
 */
export function leanSphincsSign(
  seed: Uint8Array,
  message: Uint8Array,
): Uint8Array {
  if (message.length !== LEAN_SPHINCS_MESSAGE_LENGTH) {
    throw new Error('leanSPHINCS signs 36-byte messages');
  }

  const { kept, P, prf, root, S, surrogates } = expandSecretKey(seed);

  // The randomizer: the first of R0, R0 + 1, ... whose index lands in the kept
  // leaves of the top tree.
  let R: Uint8Array = keccak256(concat(prf, P, FRAME, message)).slice(0, N);
  let index: number;
  let indices: number[];

  for (;;) {
    ({ index, indices } = digest(R, P, root, message));
    if (position(index, 2).leaf < 2 ** KEPT) {
      break;
    }
    R = increment(R);
  }

  const parts: Uint8Array[] = [R];
  const bottom = position(index, 0);
  const fors = forsSign(P, S, bottom.tree, bottom.leaf, indices);
  parts.push(...fors.signature);
  let M = fors.publicKey;

  for (let layer = 0; layer < LAYERS.length; layer++) {
    const { tree, leaf } = position(index, layer);
    parts.push(...wotsSign(P, S, layer, tree, leaf, M));

    if (layer < LAYERS.length - 1) {
      const leaves = Array.from({ length: 2 ** LAYERS[layer] }, (_, j) =>
        wotsPk(P, S, layer, tree, j),
      );
      const levels = merkle(leaves, treeNode(P, layer, tree));
      for (let z = 0; z < LAYERS[layer]; z++) {
        parts.push(levels[z][(leaf >> z) ^ 1]);
      }
      M = levels[levels.length - 1][0];
    } else {
      for (let z = 0; z < KEPT; z++) {
        parts.push(kept[z][(leaf >> z) ^ 1]);
      }
      parts.push(...surrogates);
    }
  }

  return concat(...parts);
}

/**
 * Verify a signature, as the reference verifier does.
 *
 * @param publicKey - 36-byte public key.
 * @param message - 36-byte message.
 * @param signature - Signature.
 * @returns Whether the signature is valid.
 */
export function leanSphincsVerify(
  publicKey: Uint8Array,
  message: Uint8Array,
  signature: Uint8Array,
): boolean {
  if (
    publicKey.length !== LEAN_SPHINCS_PUBLIC_KEY_LENGTH ||
    message.length !== LEAN_SPHINCS_MESSAGE_LENGTH ||
    signature.length !== LEAN_SPHINCS_SIGNATURE_LENGTH
  ) {
    return false;
  }

  const P = publicKey.subarray(0, N);
  const root = publicKey.subarray(N);
  const { index, indices } = digest(signature.subarray(0, N), P, root, message);
  let at = N + K * (A + 1) * N;
  const bottom = position(index, 0);
  let M: Uint8Array | undefined = forsPkFromSig(
    P,
    bottom.tree,
    bottom.leaf,
    indices,
    signature.subarray(N, at),
  );

  for (let layer = 0; layer < LAYERS.length; layer++) {
    const { tree, leaf } = position(index, layer);
    M = wotsPkFromSig(
      P,
      layer,
      tree,
      leaf,
      M,
      signature.subarray(at, at + 4 + V * N),
    );
    if (!M) {
      return false;
    }
    at += 4 + V * N;
    M = climb(
      M,
      leaf,
      chunks(signature.subarray(at, at + LAYERS[layer] * N), N),
      treeNode(P, layer, tree),
    );
    at += LAYERS[layer] * N;
  }

  return equal(M, root);
}

/**
 * Expand a seed into its secret key, rebuilding the kept subtree of the top
 * tree, which is cached as signing needs it again.
 *
 * @param seed - Secret seed.
 * @returns Secret key.
 */
function expandSecretKey(seed: Uint8Array): SecretKey {
  if (seed.length !== SEED_LENGTH) {
    throw new Error('leanSPHINCS keys are 32-byte seeds');
  }

  const cacheKey = toHex(seed);
  const cached = secretKeyCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const S = seed.slice();
  const o = shake256(
    concat(
      TAG,
      new Uint8Array(6),
      new Uint8Array([KEPT]),
      adrs(0, 0, Type.Keys),
      S,
    ),
    { dkLen: N + 32 },
  );
  const P = o.slice(0, N);
  const prf = o.slice(N);
  const top = LAYERS.length - 1;
  const node = treeNode(P, top, 0);
  const kept = merkle(
    Array.from({ length: 2 ** KEPT }, (_, j) => wotsPk(P, S, top, 0, j)),
    node,
  );
  const surrogates = secrets(
    P,
    S,
    LAYERS[top] - KEPT,
    adrs(top, 0, Type.Surrogate),
  );
  let root = kept[KEPT][0];
  surrogates.forEach((surrogate, i) => {
    root = node(KEPT + 1 + i, 0, concat(root, surrogate));
  });

  const secretKey = { kept, P, prf, root, S, surrogates };
  secretKeyCache.set(cacheKey, secretKey);
  return secretKey;
}

/**
 * The compressed address of FIPS 205 (ADRSc).
 *
 * @param layer - Layer.
 * @param tree - Tree index.
 * @param type - Address type.
 * @param keypair - Key pair.
 * @param word2 - Second word.
 * @param word3 - Third word.
 * @returns 22-byte address.
 */
function adrs(
  layer: number,
  tree: number,
  type: Type,
  keypair = 0,
  word2 = 0,
  word3 = 0,
): Uint8Array {
  const address = new Uint8Array(ADRS_LENGTH);
  const view = new DataView(address.buffer);
  address[0] = layer;
  view.setUint32(1, Math.floor(tree / 2 ** 32));
  view.setUint32(5, tree >>> 0);
  address[9] = type;
  view.setUint32(10, keypair);
  view.setUint32(14, word2);
  view.setUint32(18, word3);
  return address;
}

/**
 * The tweakable hash.
 *
 * @param P - Public seed.
 * @param address - Address.
 * @param x - Input.
 * @returns Hash value.
 */
function th(P: Uint8Array, address: Uint8Array, x: Uint8Array): Uint8Array {
  return keccak256(concat(P, address, x)).slice(0, N);
}

/**
 * Derive secrets from one SHAKE256 call.
 *
 * @param P - Public seed.
 * @param S - Secret seed.
 * @param count - Number of secrets.
 * @param address - Address.
 * @returns Secrets of N bytes each.
 */
function secrets(
  P: Uint8Array,
  S: Uint8Array,
  count: number,
  address: Uint8Array,
): Uint8Array[] {
  return chunks(shake256(concat(P, address, S), { dkLen: count * N }), N);
}

type Node = (z: number, i: number, x: Uint8Array) => Uint8Array;

/**
 * The levels of a tree, leaves first.
 *
 * @param leaves - Leaves.
 * @param node - Hash of the two children of node i at height z.
 * @returns Levels.
 */
function merkle(leaves: Uint8Array[], node: Node): Uint8Array[][] {
  const levels = [leaves];
  while (levels[levels.length - 1].length > 1) {
    const low = levels[levels.length - 1];
    const z = levels.length;
    levels.push(
      Array.from({ length: low.length / 2 }, (_, i) =>
        node(z, i, concat(low[2 * i], low[2 * i + 1])),
      ),
    );
  }
  return levels;
}

/**
 * The root from a leaf and its siblings.
 *
 * @param value - Leaf.
 * @param index - Leaf index.
 * @param path - Siblings.
 * @param node - Node hash.
 * @returns Root.
 */
function climb(
  value: Uint8Array,
  index: number,
  path: Uint8Array[],
  node: Node,
): Uint8Array {
  return path.reduce(
    (current, sibling, i) =>
      node(
        i + 1,
        index >> (i + 1),
        ((index >> i) & 1) === 0
          ? concat(current, sibling)
          : concat(sibling, current),
      ),
    value,
  );
}

/**
 * The node hash of a hypertree tree.
 *
 * @param P - Public seed.
 * @param layer - Layer.
 * @param tree - Tree index.
 * @returns Node hash.
 */
function treeNode(P: Uint8Array, layer: number, tree: number): Node {
  return (z, i, x) => th(P, adrs(layer, tree, Type.Tree, 0, z, i), x);
}

/**
 * Walk a WOTS+C chain.
 *
 * @param P - Public seed.
 * @param layer - Layer.
 * @param tree - Tree index.
 * @param leaf - Leaf.
 * @param i - Chain.
 * @param value - Start value.
 * @param start - Start position.
 * @param end - End position.
 * @returns End value.
 */
function chain(
  P: Uint8Array,
  layer: number,
  tree: number,
  leaf: number,
  i: number,
  value: Uint8Array,
  start: number,
  end: number,
): Uint8Array {
  let current = value;
  for (let j = start; j < end; j++) {
    current = th(P, adrs(layer, tree, Type.Chain, leaf, i, j), current);
  }
  return current;
}

/**
 * The V digits of what a one-time key signs, most significant first.
 *
 * @param P - Public seed.
 * @param layer - Layer.
 * @param tree - Tree index.
 * @param leaf - Leaf.
 * @param M - Signed value.
 * @param counter - 4-byte counter.
 * @returns Digits.
 */
function digits(
  P: Uint8Array,
  layer: number,
  tree: number,
  leaf: number,
  M: Uint8Array,
  counter: Uint8Array,
): number[] {
  const h = keccak256(
    concat(P, adrs(layer, tree, Type.Encoding, leaf), M, counter),
  );
  return Array.from({ length: V }, (_, i) =>
    i % 2 === 0 ? h[i >> 1] >> 4 : h[i >> 1] & 15,
  );
}

/**
 * The chain starts of a one-time key.
 *
 * @param P - Public seed.
 * @param S - Secret seed.
 * @param layer - Layer.
 * @param tree - Tree index.
 * @param leaf - Leaf.
 * @returns Chain starts.
 */
function wotsSecrets(
  P: Uint8Array,
  S: Uint8Array,
  layer: number,
  tree: number,
  leaf: number,
): Uint8Array[] {
  return secrets(P, S, V, adrs(layer, tree, Type.WotsPrf, leaf));
}

/**
 * The public key of a one-time key.
 *
 * @param P - Public seed.
 * @param S - Secret seed.
 * @param layer - Layer.
 * @param tree - Tree index.
 * @param leaf - Leaf.
 * @returns Public key.
 */
function wotsPk(
  P: Uint8Array,
  S: Uint8Array,
  layer: number,
  tree: number,
  leaf: number,
): Uint8Array {
  const ends = wotsSecrets(P, S, layer, tree, leaf).map((x, i) =>
    chain(P, layer, tree, leaf, i, x, 0, W - 1),
  );
  return th(P, adrs(layer, tree, Type.WotsPk, leaf), concat(...ends));
}

/**
 * A WOTS+C signature: the least counter whose digits sum to T, then the chain
 * values.
 *
 * @param P - Public seed.
 * @param S - Secret seed.
 * @param layer - Layer.
 * @param tree - Tree index.
 * @param leaf - Leaf.
 * @param M - Signed value.
 * @returns Signature parts.
 */
function wotsSign(
  P: Uint8Array,
  S: Uint8Array,
  layer: number,
  tree: number,
  leaf: number,
  M: Uint8Array,
): Uint8Array[] {
  let counter = 0;
  let x: number[];
  for (;;) {
    x = digits(P, layer, tree, leaf, M, be32(counter));
    if (x.reduce((sum, digit) => sum + digit, 0) === T) {
      break;
    }
    counter += 1;
  }
  const starts = wotsSecrets(P, S, layer, tree, leaf);
  return [
    be32(counter),
    ...starts.map((start, i) => chain(P, layer, tree, leaf, i, start, 0, x[i])),
  ];
}

/**
 * The one-time public key from a WOTS+C signature.
 *
 * @param P - Public seed.
 * @param layer - Layer.
 * @param tree - Tree index.
 * @param leaf - Leaf.
 * @param M - Signed value.
 * @param signature - Signature.
 * @returns Public key, or undefined if the digits do not sum to T.
 */
function wotsPkFromSig(
  P: Uint8Array,
  layer: number,
  tree: number,
  leaf: number,
  M: Uint8Array,
  signature: Uint8Array,
): Uint8Array | undefined {
  const x = digits(P, layer, tree, leaf, M, signature.subarray(0, 4));
  if (x.reduce((sum, digit) => sum + digit, 0) !== T) {
    return undefined;
  }
  const ends = chunks(signature.subarray(4), N).map((value, i) =>
    chain(P, layer, tree, leaf, i, value, x[i], W - 1),
  );
  return th(P, adrs(layer, tree, Type.WotsPk, leaf), concat(...ends));
}

/**
 * The node hash of FORS tree c.
 *
 * @param P - Public seed.
 * @param tree - Tree index.
 * @param leaf - Leaf.
 * @param c - FORS tree.
 * @returns Node hash.
 */
function forsNode(P: Uint8Array, tree: number, leaf: number, c: number): Node {
  return (z, i, x) =>
    th(P, adrs(0, tree, Type.ForsTree, leaf, z, (c << (A - z)) + i), x);
}

/**
 * A FORS signature.
 *
 * @param P - Public seed.
 * @param S - Secret seed.
 * @param tree - Tree index.
 * @param leaf - Leaf.
 * @param indices - Opened secret of each FORS tree.
 * @returns The FORS public key and the signature parts.
 */
function forsSign(
  P: Uint8Array,
  S: Uint8Array,
  tree: number,
  leaf: number,
  indices: number[],
): { publicKey: Uint8Array; signature: Uint8Array[] } {
  const roots: Uint8Array[] = [];
  const signature: Uint8Array[] = [];

  indices.forEach((s, c) => {
    const node = forsNode(P, tree, leaf, c);
    const sk = secrets(
      P,
      S,
      2 ** A,
      adrs(0, tree, Type.ForsPrf, leaf, 0, c << A),
    );
    const levels = merkle(
      sk.map((x, j) => node(0, j, x)),
      node,
    );
    roots.push(levels[A][0]);
    signature.push(sk[s]);
    for (let z = 0; z < A; z++) {
      signature.push(levels[z][(s >> z) ^ 1]);
    }
  });

  return {
    publicKey: th(P, adrs(0, tree, Type.ForsRoots, leaf), concat(...roots)),
    signature,
  };
}

/**
 * The FORS public key from a FORS signature.
 *
 * @param P - Public seed.
 * @param tree - Tree index.
 * @param leaf - Leaf.
 * @param indices - Opened secret of each FORS tree.
 * @param signature - Signature.
 * @returns Public key.
 */
function forsPkFromSig(
  P: Uint8Array,
  tree: number,
  leaf: number,
  indices: number[],
  signature: Uint8Array,
): Uint8Array {
  const openings = chunks(signature, (A + 1) * N);
  const roots = indices.map((s, c) => {
    const node = forsNode(P, tree, leaf, c);
    const opening = openings[c];
    return climb(
      node(0, s, opening.subarray(0, N)),
      s,
      chunks(opening.subarray(N), N),
      node,
    );
  });
  return th(P, adrs(0, tree, Type.ForsRoots, leaf), concat(...roots));
}

/**
 * The digest of a message: the leaf of the hypertree and the K FORS indices.
 *
 * @param R - Randomizer.
 * @param P - Public seed.
 * @param root - Root.
 * @param message - Message.
 * @returns Leaf index and FORS indices.
 */
function digest(
  R: Uint8Array,
  P: Uint8Array,
  root: Uint8Array,
  message: Uint8Array,
): { index: number; indices: number[] } {
  const d = keccak256(concat(R, P, root, FRAME, message));
  let bits = 0n;
  for (let i = 0; i < 20; i++) {
    bits = (bits << 8n) | BigInt(d[i]);
  }
  const indices = Array.from({ length: K }, (_, c) =>
    Number((bits >> BigInt(160 - A * (c + 1))) & BigInt(2 ** A - 1)),
  );
  const high = ((d[20] << 16) | (d[21] << 8) | d[22]) % 2 ** 23;
  const index = high * 2 ** 5 + (d[23] % 2 ** 5);
  return { index, indices };
}

/**
 * The tree and leaf of an index at a layer.
 *
 * @param index - Hypertree leaf index.
 * @param layer - Layer.
 * @returns Tree and leaf.
 */
function position(
  index: number,
  layer: number,
): { leaf: number; tree: number } {
  const below = LAYERS.slice(0, layer).reduce((sum, h) => sum + h, 0);
  const e = Math.floor(index / 2 ** below);
  return {
    leaf: e % 2 ** LAYERS[layer],
    tree: Math.floor(e / 2 ** LAYERS[layer]),
  };
}

/**
 * Increment a big-endian value, wrapping around.
 *
 * @param value - Value.
 * @returns Value plus one.
 */
function increment(value: Uint8Array): Uint8Array {
  const next = value.slice();
  for (let i = next.length - 1; i >= 0; i--) {
    next[i] = (next[i] + 1) & 0xff;
    if (next[i] !== 0) {
      break;
    }
  }
  return next;
}

/**
 * Encode a 32-bit big-endian integer.
 *
 * @param value - Value.
 * @returns 4 bytes.
 */
function be32(value: number): Uint8Array {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value);
  return bytes;
}

/**
 * Split bytes into chunks.
 *
 * @param bytes - Bytes.
 * @param size - Chunk size.
 * @returns Chunks.
 */
function chunks(bytes: Uint8Array, size: number): Uint8Array[] {
  return Array.from({ length: Math.ceil(bytes.length / size) }, (_, i) =>
    bytes.subarray(i * size, (i + 1) * size),
  );
}

/**
 * Concatenate byte arrays.
 *
 * @param parts - Byte arrays.
 * @returns Concatenation.
 */
function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/**
 * Compare byte arrays.
 *
 * @param a - First.
 * @param b - Second.
 * @returns Whether they are equal.
 */
function equal(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

/**
 * Encode bytes as hex.
 *
 * @param bytes - Bytes.
 * @returns Hex.
 */
function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
}
