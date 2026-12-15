/**
 * Convert a `BufferSource` to a `Uint8Array` view over the same bytes.
 *
 * @param source - The `ArrayBuffer`, typed array, or `DataView` to convert.
 * @returns A `Uint8Array` sharing memory with the source.
 */
export function toUint8Array(source: BufferSource): Uint8Array<ArrayBuffer> {
  if (source instanceof ArrayBuffer) {
    return new Uint8Array(source);
  }
  return new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
}

/**
 * Assert that a byte array has an exact expected length, throwing a descriptive
 * error otherwise.
 *
 * @param label - The human-readable name of the value being checked.
 * @param value - The byte array to measure.
 * @param expected - The exact number of bytes the value must contain.
 * @param scheme - The scheme name used in the error message.
 * @throws If `value` does not contain exactly `expected` bytes.
 */
export function assertByteLength(
  label: 'private key' | 'public key' | 'signature' | 'seed' | 'cipher text',
  value: Uint8Array,
  expected: number,
  scheme: string,
): void {
  if (value.length !== expected) {
    const capitalized = `${label[0].toUpperCase()}${label.slice(1)}`;
    throw new Error(
      `Invalid ${label} length: ${capitalized} must be exactly ${expected} bytes for ${scheme}.`,
    );
  }
}

/**
 * Concatenate byte chunks with a 4-byte big-endian length prefix before each
 * chunk, producing an unambiguous encoding that binds the chunks together.
 *
 * @param chunks - The byte chunks to encode in order.
 * @returns The length-prefixed concatenation of every chunk.
 */
export function encodeLengthPrefixed(
  chunks: Uint8Array[],
): Uint8Array<ArrayBuffer> {
  const totalLength = chunks.reduce((sum, chunk) => sum + 4 + chunk.length, 0);
  const result = new Uint8Array(totalLength);
  const view = new DataView(result.buffer);
  let offset = 0;
  for (const chunk of chunks) {
    view.setUint32(offset, chunk.length, false);
    offset += 4;
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}
