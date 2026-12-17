import {
  areUint8ArraysEqual,
  concatBytes,
  hexToBytes,
  stringToBytes,
} from '@metamask/byte-utils';
import {
  AUTH_CONNECTION_BY_NAMESPACE,
  parseSeedlessAuthData,
} from '@metamask/seedless-onboarding-controller';
import type {
  AuthConnection,
  SeedlessAuthData,
} from '@metamask/seedless-onboarding-controller';
import { isObject } from '@metamask/type-utils';

import { fromBase64Url, generateSigningKey, hash, sign } from './crypto.js';
import { MfaRecoveryError } from './errors.js';
import { isEnrolledInEvery, isFulfilledResult } from './replica-utils.js';
import type {
  AuthControllerToken,
  GetIdentifiersResponse,
  Identifier,
  IdentifierAuthMode,
  IdentifierAuthorization,
  KeyBoundCredential,
  KeyBoundIdentifierLogin,
  KeyBoundIdentifierToken,
  KeyBoundIdentifierTokenRequest,
  RecoveryEscrowProvider,
  RecoveryIdentifierAuthProvider,
  WritingPendingOperation,
} from './types.js';

/**
 * Minimum identifier count for register and updateIdentifiers.
 */
export const MIN_IDENTIFIERS = 2;

/**
 * Maximum identifier count escrows accept.
 */
export const MAX_IDENTIFIERS = 16;

/**
 * Seconds an identifier token stays valid. Escrows allow one more minute of
 * clock difference.
 */
const IDENTIFIER_TOKEN_LIFETIME_SECONDS = 5 * 60;

/**
 * Distinct identifier identities (`type` + `namespace` + `value`).
 *
 * @param identifiers - Identifier list.
 * @returns Distinct identity count.
 */
export function countDistinctIdentifiers(identifiers: Identifier[]): number {
  return new Set(
    identifiers.map(
      ({ type, namespace, value }) =>
        `${type}\0${namespace}\0${type === 'siwe' ? value.toLowerCase() : value}`,
    ),
  ).size;
}

/**
 * @param identifier - SIWE identifier.
 * @returns The verifier's `domain:chainId`, which escrows use as the namespace.
 */
export function getSiweNamespace(identifier: Identifier): string | undefined {
  const { verifier } = identifier;
  if (!isObject(verifier)) {
    return undefined;
  }
  const { domain, chainId } = verifier;
  if (
    typeof domain !== 'string' ||
    !/^[^/ ]+$/u.test(domain) ||
    typeof chainId !== 'number' ||
    !Number.isSafeInteger(chainId) ||
    chainId < 0
  ) {
    return undefined;
  }
  return `${domain}:${chainId}`;
}

/**
 * Trusted identifier-type registry. Escrows and the controller derive the
 * authentication mode from this table, never from a client-selected flag.
 *
 * TODO: MFA-605 / MFA-606 / MFA-568 — add `emailOtp` / `smsOtp` as
 * `escrow-challenge` once escrow OTP commands exist.
 */
export const IDENTIFIER_AUTH_MODES: Record<string, IdentifierAuthMode> = {
  social: 'key-bound',
  passkey: 'key-bound',
  siwe: 'key-bound',
};

export type AuthorizedEscrow = {
  escrow: RecoveryEscrowProvider;
  authorizations: IdentifierAuthorization[];
};

/**
 * Logs in an identifier with a fresh proof key and checks the returned token
 * is bound to the request. Returns everything the provider issued; callers
 * use only the parts they need. An empty request `identifier.value` may bind
 * to the subject the provider discovers (see metamask-mobile OIDC identifier
 * provider).
 *
 * @param params - Identifier login parameters.
 * @param params.identifier - Identifier to log in.
 * @param params.requestHash - Request hash bound to the token.
 * @param params.now - Current Unix time in seconds.
 * @param params.identifierAuthProvider - Provider for key-bound assertions.
 * @returns Key-bound credential and the unvalidated seedless auth data, if
 * the provider returned any.
 * @throws If the returned token is not bound to this identifier and request.
 */
export async function requestIdentifierLogin({
  identifier,
  requestHash,
  now,
  identifierAuthProvider,
}: {
  identifier: Identifier;
  requestHash: string;
  now: number;
  identifierAuthProvider: RecoveryIdentifierAuthProvider;
}): Promise<KeyBoundCredential & { seedlessAuthData?: unknown }> {
  const proofKey = await generateSigningKey();
  const request = {
    identifier,
    proofPublicKey: proofKey.publicKey,
    requestHash,
    notAfter: now + IDENTIFIER_TOKEN_LIFETIME_SECONDS,
  };
  const login: Partial<KeyBoundIdentifierLogin> | null | undefined =
    await identifierAuthProvider.getKeyBoundIdentifierLogin(request);
  const token: unknown = login?.token;
  if (!login || !isTokenBoundToRequest(token, request)) {
    throwInvalidIdentifierToken();
  }
  return {
    token,
    proofPrivateKey: proofKey.privateKey,
    seedlessAuthData: login.seedlessAuthData,
  };
}

const ESCROW_PASSKEY_CHALLENGE_PREFIX = stringToBytes('MetaMask escrow login:');

/**
 * @param request - Login request sent to the identifier provider.
 * @returns The WebAuthn challenge for an escrow passkey login:
 * `MetaMask escrow login:` followed by
 * `hash([proofPublicKey, requestHash, notAfter])`.
 */
export async function getEscrowPasskeyChallenge(
  request: KeyBoundIdentifierTokenRequest,
): Promise<Uint8Array> {
  const { proofPublicKey, requestHash, notAfter } = request;
  return concatBytes([
    ESCROW_PASSKEY_CHALLENGE_PREFIX,
    hexToBytes(await hash([proofPublicKey, requestHash, notAfter])),
  ]);
}

/**
 * Clients must refuse to sign any non-escrow passkey challenge (e.g. Auth API
 * MFA) for which this returns `true`, so a compromised Auth API cannot collect
 * a passkey signature the escrow accepts.
 *
 * @param challenge - Base64url WebAuthn challenge.
 * @returns Whether the challenge starts with the escrow passkey prefix.
 * @throws If the challenge is not base64url. Treat this as a refusal too.
 */
export function isEscrowPasskeyChallenge(challenge: string): boolean {
  const bytes = fromBase64Url(challenge);
  return areUint8ArraysEqual(
    bytes.subarray(0, ESCROW_PASSKEY_CHALLENGE_PREFIX.length),
    ESCROW_PASSKEY_CHALLENGE_PREFIX,
  );
}

/**
 * @param token - Token returned by the identifier provider.
 * @param request - Login request sent to the provider.
 * @returns Whether the token is bound to the identifier, proof key, request,
 * and `notAfter`. An empty request `value` binds to any non-empty token
 * `value`.
 */
function isTokenBoundToRequest(
  token: unknown,
  request: KeyBoundIdentifierTokenRequest,
): token is KeyBoundIdentifierToken {
  if (typeof token !== 'object' || token === null) {
    return false;
  }
  const { identifier, proofPublicKey, requestHash, notAfter } = request;
  const candidate = token as Partial<KeyBoundIdentifierToken>;
  const tokenIdentifier = candidate.identifier;
  if (
    candidate.requestHash !== requestHash ||
    candidate.notAfter !== notAfter ||
    !(candidate.proofPublicKey instanceof Uint8Array) ||
    !areUint8ArraysEqual(candidate.proofPublicKey, proofPublicKey) ||
    tokenIdentifier === undefined ||
    tokenIdentifier.type !== identifier.type ||
    tokenIdentifier.namespace !== identifier.namespace
  ) {
    return false;
  }
  if (identifier.value === '') {
    return tokenIdentifier.value.length > 0;
  }
  return tokenIdentifier.value === identifier.value;
}

/**
 * Expected seedless `authConnection` for a social identifier, if known.
 *
 * @param identifier - Authenticated identifier.
 * @returns Matching connection, or `undefined` when the identifier is not a
 * known social issuer.
 */
export function expectedSeedlessAuthConnection(
  identifier: Identifier,
): AuthConnection | undefined {
  if (identifier.type !== 'social') {
    return undefined;
  }
  return AUTH_CONNECTION_BY_NAMESPACE[identifier.namespace];
}

/**
 * Validates seedless auth data shape, strips unknown fields, and checks that
 * `authConnection` matches the expected provider for the authenticated social
 * identifier's issuer namespace. It does not verify that tokens belong to the
 * same subject / `userId` as the identifier value.
 *
 * @param data - Provider-returned seedless auth data.
 * @param identifier - Identifier that was authenticated.
 * @returns Documented seedless auth data fields only.
 */
export function validateSeedlessAuthData(
  data: unknown,
  identifier: Identifier,
): SeedlessAuthData {
  const seedlessAuthData = parseSeedlessAuthData(data);
  if (seedlessAuthData === undefined) {
    throw new MfaRecoveryError(
      'Incomplete seedless auth data',
      'invalid_seedless_auth_data',
    );
  }
  const expectedConnection = expectedSeedlessAuthConnection(identifier);
  if (
    expectedConnection === undefined ||
    seedlessAuthData.authConnection !== expectedConnection
  ) {
    throw new MfaRecoveryError(
      'Seedless auth data does not match the authenticated identifier',
      'invalid_seedless_auth_data',
    );
  }
  return seedlessAuthData;
}

function throwInvalidIdentifierToken(): never {
  throw new MfaRecoveryError(
    'Identifier token is not bound to this request',
    'invalid_identifier_token',
  );
}

/**
 * Presents key-bound credentials to each escrow that provides a challenge. All
 * of an escrow's proofs share its one challenge.
 *
 * @param params - Escrow authorization parameters.
 * @param params.escrows - Escrows to authorize.
 * @param params.credentials - Key-bound identifier credentials.
 * @param params.authControllerToken - Approval each escrow keys its challenge
 * to.
 * @returns Successful escrow authorizations.
 */
export async function authorizeEscrowsWithToken({
  escrows,
  credentials,
  authControllerToken,
}: {
  escrows: RecoveryEscrowProvider[];
  credentials: KeyBoundCredential[];
  authControllerToken: AuthControllerToken;
}): Promise<AuthorizedEscrow[]> {
  const challengeResults = await Promise.allSettled(
    escrows.map((escrow) => escrow.generateChallenge(authControllerToken)),
  );
  const challenges = challengeResults.flatMap((result, index) =>
    isFulfilledResult(result)
      ? [{ escrow: escrows[index], challenge: result.value }]
      : [],
  );
  const authorizationResults = await Promise.allSettled(
    challenges.map(async ({ escrow, challenge }) => ({
      escrow,
      authorizations: await Promise.all(
        credentials.map(async ({ token, proofPrivateKey }) => {
          const message = await hash([token, challenge.id, token.requestHash]);
          return {
            kind: 'key-bound' as const,
            token,
            proof: {
              challengeId: challenge.id,
              requestHash: token.requestHash,
              signature: await sign(proofPrivateKey, message),
            },
          };
        }),
      ),
    })),
  );
  return authorizationResults
    .filter(isFulfilledResult)
    .map((result) => result.value);
}

/**
 * @param writing - Writing pending mutation.
 * @param records - Records of the escrows to write.
 * @returns The payload's SIWE identifiers some escrow has not enrolled.
 */
export function findNewSiweIdentifiers(
  writing: WritingPendingOperation,
  records: GetIdentifiersResponse[],
): Identifier[] {
  const { mutation, payload } = writing;
  const siweIdentifiers =
    'identifiers' in payload
      ? payload.identifiers.filter(({ type }) => type === 'siwe')
      : [];
  if (mutation.operation === 'register') {
    return siweIdentifiers;
  }
  return siweIdentifiers.filter(
    (identifier) => !isEnrolledInEvery(records, identifier),
  );
}

/**
 * Returns the auth mode for an identifier type.
 *
 * @param type - Identifier type.
 * @returns Auth mode.
 * @throws If the type is not in the trusted registry.
 */
export function getIdentifierAuthMode(type: string): IdentifierAuthMode {
  const mode = IDENTIFIER_AUTH_MODES[type];
  if (mode === undefined) {
    throw new MfaRecoveryError(
      `Unknown identifier type: ${type}`,
      'unknown_identifier_type',
    );
  }
  return mode;
}
