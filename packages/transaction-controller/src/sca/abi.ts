import { Interface, defaultAbiCoder } from '@ethersproject/abi';
import { add0x, bytesToHex, hexToBytes, remove0x } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { keccak256 } from 'ethereum-cryptography/keccak';

/** lean-account signer: an ERC-7913 verifier and key. */
export type PQSigner = {
  key: Hex;
  verifier: Hex;
};

/** ABI of the PQ Lean DeleGator methods the wallet uses. */
export const PQ_DELEGATOR_ABI = new Interface([
  'function disableECDSA()',
  'function execute(bytes32 mode, bytes executionCalldata)',
  'function initialize((address verifier, bytes key)[] initial)',
  'function isECDSADisabled() view returns (bool)',
  'function migrate(address target, bytes initData)',
  'function setSigners((address verifier, bytes key)[] signers)',
  'function setSigners4337((address verifier, bytes key)[] list, bytes[] proofs)',
  'function setSignersAndMigrate((address verifier, bytes key)[] next, address target, bytes initData)',
  'function signers() view returns ((address verifier, bytes key)[])',
  'function verifyFrame()',
]);

/** Methods of the account managing its own keys, never callable by dApps. */
export const KEY_MANAGEMENT_METHODS = [
  'disableECDSA',
  'initialize',
  'migrate',
  'setSigners',
  'setSigners4337',
  'setSignersAndMigrate',
];

/** ERC-7579 mode of a batch of calls reverting on failure. */
const BATCH_MODE: Hex =
  '0x0100000000000000000000000000000000000000000000000000000000000000';

const EXECUTIONS_TYPE = 'tuple(address target, uint256 value, bytes callData)[]';

/** A call of an ERC-7579 batch. */
export type PQExecution = {
  data: Hex;
  to: Hex;
};

/** EIP-712 domain name of lean-account messages. */
export const LEAN_ACCOUNT_DOMAIN_NAME = 'LeanAccount';

/** EIP-712 domain version of lean-account messages. */
const LEAN_ACCOUNT_DOMAIN_VERSION = '1';

const DOMAIN_TYPEHASH = keccakText(
  'EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)',
);

const SIGNER_TYPEHASH = keccakText('Signer(address verifier,bytes key)');

const SET_SIGNERS_TYPEHASH = keccakText(
  'SetSigners(Signer[] signers)Signer(address verifier,bytes key)',
);

const ACCOUNT_MESSAGE_TYPEHASH = keccakText('AccountMessage(bytes32 hash)');

/**
 * Get the selector of a PQ Lean DeleGator method.
 *
 * @param name - Method name.
 * @returns Selector.
 */
export function getSelector(name: string): Hex {
  return PQ_DELEGATOR_ABI.getSighash(name) as Hex;
}

/**
 * Encode a call of a PQ Lean DeleGator method.
 *
 * @param name - Method name.
 * @param args - Arguments.
 * @returns Call data.
 */
export function encodeCall(name: string, args: unknown[] = []): Hex {
  return PQ_DELEGATOR_ABI.encodeFunctionData(name, args) as Hex;
}

/**
 * Encode a self-call of the DeleGator's `execute` with a batch of calls.
 *
 * @param executions - Calls.
 * @returns Call data.
 */
export function encodeBatch(executions: PQExecution[]): Hex {
  return encodeCall('execute', [
    BATCH_MODE,
    defaultAbiCoder.encode(
      [EXECUTIONS_TYPE],
      [executions.map(({ data, to }) => [to, 0, data])],
    ),
  ]);
}

/**
 * Decode the calls of call data of the DeleGator's `execute` with a batch.
 *
 * @param data - Call data.
 * @returns Calls, or undefined if not a batch.
 */
export function decodeBatch(data?: string): PQExecution[] | undefined {
  if (!data?.toLowerCase().startsWith(getSelector('execute'))) {
    return undefined;
  }

  try {
    const [mode, executionCalldata] = PQ_DELEGATOR_ABI.decodeFunctionData(
      'execute',
      data,
    ) as unknown as [string, string];

    if (mode.toLowerCase() !== BATCH_MODE) {
      return undefined;
    }

    const [executions] = defaultAbiCoder.decode(
      [EXECUTIONS_TYPE],
      executionCalldata,
    ) as unknown as [{ callData: string; target: string }[]];

    return executions.map(({ callData, target }) => ({
      data: callData.toLowerCase() as Hex,
      to: target.toLowerCase() as Hex,
    }));
  } catch {
    return undefined;
  }
}

/**
 * Decode the signers registered by call data of `initialize`,
 * `setSigners4337` or `setSignersAndMigrate`, or of a batch of
 * `setSigners4337` then `disableECDSA`.
 *
 * @param data - Call data.
 * @returns Method name, signers, and whether the registration disables
 * ECDSA, or undefined if not a registration.
 */
export function decodeRegistration(
  data?: string,
): { disableECDSA: boolean; name: string; signers: PQSigner[] } | undefined {
  const batch = decodeBatch(data);

  if (batch) {
    const [registration, disable] = batch;

    if (
      batch.length !== 2 ||
      registration.to !== disable.to ||
      disable.data !== getSelector('disableECDSA')
    ) {
      return undefined;
    }

    const decoded = decodeRegistration(registration.data);

    return decoded?.name === 'setSigners4337'
      ? { ...decoded, disableECDSA: true }
      : undefined;
  }

  if (!data || data.length < 10) {
    return undefined;
  }

  const registrations = ['initialize', 'setSigners4337', 'setSignersAndMigrate'];

  const selector = data.slice(0, 10).toLowerCase();
  const name = registrations.find((method) => getSelector(method) === selector);

  if (!name) {
    return undefined;
  }

  try {
    const [list] = PQ_DELEGATOR_ABI.decodeFunctionData(
      name,
      data,
    ) as unknown as [{ key: string; verifier: string }[]];

    return {
      disableECDSA: name === 'setSignersAndMigrate',
      name,
      signers: list.map(({ key, verifier }) => ({
        key: key.toLowerCase() as Hex,
        verifier: verifier.toLowerCase() as Hex,
      })),
    };
  } catch {
    return undefined;
  }
}

/**
 * Decode the result of `signers()`.
 *
 * @param result - Call result.
 * @returns Signers.
 */
export function decodeSigners(result: Hex): PQSigner[] {
  const [list] = PQ_DELEGATOR_ABI.decodeFunctionResult(
    'signers',
    result,
  ) as unknown as [{ key: string; verifier: string }[]];

  return list.map(({ key, verifier }) => ({
    key: key.toLowerCase() as Hex,
    verifier: verifier.toLowerCase() as Hex,
  }));
}

/**
 * Get the EIP-712 `SetSigners` digest each proposed signer signs to prove
 * possession, as the PQ Lean DeleGator's `setSignersHash`.
 *
 * @param request - Request.
 * @param request.account - Account.
 * @param request.chainId - Chain ID.
 * @param request.signers - Ordered signer list.
 * @returns Digest.
 */
export function getSetSignersHash({
  account,
  chainId,
  signers,
}: {
  account: Hex;
  chainId: Hex;
  signers: PQSigner[];
}): Hex {
  const signerHashes = signers.map(({ key, verifier }) =>
    remove0x(
      keccakAbi(
        ['bytes32', 'address', 'bytes32'],
        [SIGNER_TYPEHASH, verifier, keccakHex(key)],
      ),
    ),
  );

  const struct = keccakAbi(
    ['bytes32', 'bytes32'],
    [SET_SIGNERS_TYPEHASH, keccakHex(add0x(signerHashes.join('')))],
  );

  return getTypedDataHash({ account, chainId, struct });
}

/**
 * Get the digest every signer of an account signs for an ERC-1271 hash, as
 * lean-account's `messageHash`: the EIP-712 `AccountMessage` of the hash at
 * the account.
 *
 * @param request - Request.
 * @param request.account - Account.
 * @param request.chainId - Chain ID.
 * @param request.hash - ERC-1271 hash.
 * @returns Digest.
 */
export function getMessageHash({
  account,
  chainId,
  hash,
}: {
  account: Hex;
  chainId: Hex;
  hash: Hex;
}): Hex {
  return getTypedDataHash({
    account,
    chainId,
    struct: keccakAbi(['bytes32', 'bytes32'], [ACCOUNT_MESSAGE_TYPEHASH, hash]),
  });
}

/**
 * Hash hex bytes with keccak256.
 *
 * @param value - Bytes.
 * @returns Hash.
 */
export function keccakHex(value: Hex): Hex {
  return bytesToHex(keccak256(hexToBytes(value)));
}

/**
 * Hash ABI-encoded values with keccak256.
 *
 * @param types - ABI types.
 * @param values - Values.
 * @returns Hash.
 */
function keccakAbi(types: string[], values: unknown[]): Hex {
  return keccakHex(defaultAbiCoder.encode(types, values) as Hex);
}

/**
 * Get the EIP-712 hash of a lean-account message at an account.
 *
 * @param request - Request.
 * @param request.account - Account, the verifying contract.
 * @param request.chainId - Chain ID.
 * @param request.struct - Struct hash.
 * @returns Hash.
 */
function getTypedDataHash({
  account,
  chainId,
  struct,
}: {
  account: Hex;
  chainId: Hex;
  struct: Hex;
}): Hex {
  const domain = keccakAbi(
    ['bytes32', 'bytes32', 'bytes32', 'uint256', 'address'],
    [
      DOMAIN_TYPEHASH,
      keccakText(LEAN_ACCOUNT_DOMAIN_NAME),
      keccakText(LEAN_ACCOUNT_DOMAIN_VERSION),
      chainId,
      account,
    ],
  );

  return keccakHex(add0x(`1901${remove0x(domain)}${remove0x(struct)}`));
}

/**
 * Hash UTF-8 text with keccak256.
 *
 * @param text - Text.
 * @returns Hash.
 */
function keccakText(text: string): Hex {
  return bytesToHex(keccak256(new TextEncoder().encode(text)));
}
