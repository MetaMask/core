/**
 * Build channel of the MetaMask client. Only release-candidate builds send
 * it, so the on-ramp API can evaluate them against release-candidate flag
 * configuration and flags turned on for RC testing don't reach other builds
 * of the same version. Every other build sends nothing and is evaluated
 * against the flags of whichever API environment it calls.
 */
export enum RampsClientBuild {
  ReleaseCandidate = 'rc',
}

/** Host-supplied MetaMask client identity. All fields optional. */
export type RampsClientIdentity = {
  /** Product id, e.g. `metamask-mobile` or `metamask-extension`. */
  clientProduct?: string;
  /** App SemVer, e.g. `8.9.0` (not the ramps-controller package version). */
  clientVersion?: string;
  /** Build channel. Only `rc` is sent; any other value is left out. */
  clientBuild?: RampsClientBuild;
};

/**
 * Query-param names for the client identity, sent on every on-ramp API
 * request. Identity travels in the URL (not headers) because the on-ramp CDN
 * cache key is the URL — the API's version-gated feature flags evaluate these
 * params so cached responses always match the requesting cohort.
 */
export const RAMPS_CLIENT_PRODUCT_PARAM = 'clientProduct';
export const RAMPS_CLIENT_VERSION_PARAM = 'clientVersion';
export const RAMPS_CLIENT_BUILD_PARAM = 'clientBuild';

const RAMPS_CLIENT_BUILDS: readonly string[] = Object.values(RampsClientBuild);

/**
 * Checks whether a value is a known {@link RampsClientBuild}.
 *
 * @param value - Value to check.
 * @returns Whether the value is `rc`.
 */
export function isRampsClientBuild(value: unknown): value is RampsClientBuild {
  return typeof value === 'string' && RAMPS_CLIENT_BUILDS.includes(value);
}

/**
 * Appends the identity as query params (CDN cache-key friendly), omitting
 * empty values. See {@link RAMPS_CLIENT_PRODUCT_PARAM}.
 *
 * `clientBuild` is sent only when it is a known {@link RampsClientBuild}. A
 * missing or unknown build is left out, so the API evaluates the request the
 * same way as one from a client that does not send the param.
 *
 * @param url - URL to mutate.
 * @param identity - Optional product, version and build.
 */
export function addRampsClientIdentityParams(
  url: URL,
  identity: RampsClientIdentity,
): void {
  if (identity.clientProduct) {
    url.searchParams.set(RAMPS_CLIENT_PRODUCT_PARAM, identity.clientProduct);
  }
  if (identity.clientVersion) {
    url.searchParams.set(RAMPS_CLIENT_VERSION_PARAM, identity.clientVersion);
  }
  if (isRampsClientBuild(identity.clientBuild)) {
    url.searchParams.set(RAMPS_CLIENT_BUILD_PARAM, identity.clientBuild);
  }
}
