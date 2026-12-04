import type { JsonRpcRequest } from '@metamask/utils';
import { Duration, inMilliseconds } from '@metamask/utils';
import { Transform } from 'readable-stream';

export const THREE_MINUTES = inMilliseconds(3, Duration.Minute);

type ExpirySet = {
  add(value: string | number | null): boolean;
  destroy(): void;
};

/**
 * Creates a set abstraction whose values expire after three minutes.
 *
 * @returns The expiry set.
 */
const makeExpirySet = (): ExpirySet => {
  const map: Map<string | number | null, number> = new Map();

  const timerId = setInterval(() => {
    const cutoffTime = Date.now() - THREE_MINUTES;

    for (const [id, timestamp] of map.entries()) {
      if (timestamp <= cutoffTime) {
        map.delete(id);
      } else {
        break;
      }
    }
  }, THREE_MINUTES);

  return {
    /**
     * Attempts to add a value to the set.
     *
     * @param value - The value to add.
     * @returns `true` if the value was added, and `false` if it already existed.
     */
    add(value: string | number | null): boolean {
      if (!map.has(value)) {
        map.set(value, Date.now());
        return true;
      }
      return false;
    },

    /**
     * Clear the map and tear down the underlying timer.
     */
    destroy(): void {
      map.clear();
      clearInterval(timerId);
    },
  };
};

/**
 * Returns a transform stream that filters out requests whose ids we've already seen.
 * Ignores JSON-RPC notifications, i.e. requests with an `undefined` id.
 *
 * @returns The stream object.
 */
export function createDuplicateRequestFilterStream(): Transform {
  const seenRequestIds = makeExpirySet();
  return new Transform({
    transform(chunk: JsonRpcRequest, _, callback): void {
      // JSON-RPC notifications have no ids; our only recourse is to let them through.
      const hasNoId = chunk.id === undefined;
      const requestNotYetSeen = seenRequestIds.add(chunk.id);

      if (hasNoId || requestNotYetSeen) {
        callback(null, chunk);
      } else {
        // eslint-disable-next-line no-console
        console.debug(`RPC request with id "${chunk.id}" already seen.`);
        callback();
      }
    },
    destroy(error, callback): void {
      seenRequestIds.destroy();
      callback(error);
    },
    objectMode: true,
  });
}
