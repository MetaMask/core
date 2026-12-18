/**
 * Lighter POC e2e driver (TAT-3766).
 *
 * Runs REAL calls against Lighter testnet through the Go/WASM signer built
 * from source. Phased so a recipe can compose each step as its own command
 * node with per-phase assertions:
 *
 *   yarn workspace @metamask/perps-controller exec tsx tests/e2e/lighter.e2e.ts \
 *     --phase=sign-only|register|replace-key|order-lifecycle|controller [--out=DIR] [--market=SOL]
 *
 * Credentials:
 *   LIGHTER_E2E_ETH_KEY  L1 private key, supplied through the environment.
 *   --use-dummy-eth-key  Explicitly use lighter-python's PUBLIC dummy
 *                        testnet key (accountIndex 720; never use for funds).
 *   --account-index=N    Lighter account index (default 720).
 *   --api-key-index=N    API key slot (default 7).
 *   --wasm-dir=DIR       Verified artifact dir from build-wasm.sh (default
 *                        <repo>/temp/lighter-wasm).
 *
 * Each phase writes <out>/<phase>.json and prints PASS/FAIL lines;
 * process.exitCode = 1 on failure (advanced-orders e2e conventions).
 */

import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MessengerActions,
  MessengerEvents,
  MockAnyNamespace,
} from '@metamask/messenger';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { privateKeyToAccount } from 'viem/accounts';

import {
  computeLighterMinOrderSize,
  LIGHTER_MAX_TRADING_API_KEY_INDEX,
  LIGHTER_MIN_TRADING_API_KEY_INDEX,
  LIGHTER_TESTNET_CHAIN_ID,
} from '../../src/constants/lighterConfig.js';
import type { PerpsControllerMessenger } from '../../src/PerpsController.js';
import { LighterProvider } from '../../src/providers/LighterProvider.js';
import {
  convertKeysToCamelCase,
  LighterClientService,
} from '../../src/services/LighterClientService.js';
import type {
  PerpsAccountSigner,
  PerpsPlatformDependencies,
} from '../../src/types/index.js';
import type {
  LighterEditableOrder,
  LighterSignerBridge,
  LighterSignerOperation,
  LighterSignerResult,
  LighterWasmCall,
} from '../../src/types/lighter-types.js';
import {
  cancelExactOrder,
  isActiveLighterOrderStatus,
} from './lighter/exactOrderCleanup.js';
import { createNodeWasmBridge } from './lighter/nodeWasmBridge.js';

// lighter-python's public dummy testnet key (examples/system_setup.py) —
// accountIndex 720 on testnet. NOT a secret.
const DEFAULT_DUMMY_ETH_KEY =
  '0x1234567812345678123456781234567812345678123456781234567812345678';

const PACKAGE_ROOT = resolve(import.meta.dirname, '..', '..');
const REPO_ROOT = resolve(PACKAGE_ROOT, '..', '..');

type PhaseResult = {
  phase: string;
  ok: boolean;
  checks: { name: string; ok: boolean; detail?: string }[];
  [key: string]: unknown;
};

const args = new Map<string, string>();
for (const arg of process.argv.slice(2)) {
  const match = /^--([^=]+)(?:=(.*))?$/u.exec(arg);
  if (match) {
    args.set(match[1], match[2] ?? 'true');
  }
}

const PHASE = args.get('phase') ?? 'sign-only';
const OUT_DIR = resolve(
  args.get('out') ?? join(REPO_ROOT, 'temp', 'lighter-e2e'),
);
const MARKET = args.get('market') ?? 'SOL';
const WASM_DIR = resolve(
  args.get('wasm-dir') ?? join(REPO_ROOT, 'temp', 'lighter-wasm'),
);
if (args.has('eth-key')) {
  throw new Error(
    'Do not pass private keys through --eth-key; use LIGHTER_E2E_ETH_KEY',
  );
}
const useDummyEthKey = args.get('use-dummy-eth-key') === 'true';
// This executable intentionally reads its dedicated credential variable.
// eslint-disable-next-line n/no-process-env
const configuredEthKey = process.env.LIGHTER_E2E_ETH_KEY;
if (configuredEthKey && useDummyEthKey) {
  throw new Error(
    'Choose either LIGHTER_E2E_ETH_KEY or --use-dummy-eth-key, not both',
  );
}
if (!configuredEthKey && !useDummyEthKey) {
  throw new Error(
    'Lighter e2e credentials missing: set LIGHTER_E2E_ETH_KEY or explicitly pass --use-dummy-eth-key',
  );
}
const ETH_KEY = (configuredEthKey ?? DEFAULT_DUMMY_ETH_KEY) as `0x${string}`;
const LIGHTER_CLIENT_SEED = createHash('sha256')
  .update('MetaMask Lighter e2e client key')
  .update(ETH_KEY)
  .digest('hex');
const ACCOUNT_INDEX = Number(args.get('account-index') ?? 720);
const API_KEY_INDEX = Number(args.get('api-key-index') ?? 7);

const viemAccount = privateKeyToAccount(ETH_KEY);

/**
 * Create the client-owned signer bridge used by this e2e process.
 *
 * @returns The ready signer bridge.
 */
async function createE2eSignerBridge(): Promise<LighterSignerBridge> {
  return await createNodeWasmBridge(WASM_DIR, {
    clientSeed: LIGHTER_CLIENT_SEED,
  });
}

/**
 * Refuse to sign as any account other than the e2e viem account.
 *
 * @param address - The address the controller asked to sign as.
 */
function assertSignerAddress(address: string): void {
  if (address.toLowerCase() !== viemAccount.address.toLowerCase()) {
    throw new Error(
      `accountSigner asked to sign as ${address}, expected ${viemAccount.address}`,
    );
  }
}

/**
 * Signs as the e2e viem account, in place of a wallet's KeyringController.
 */
const accountSigner: PerpsAccountSigner = {
  signTypedData: async (address, payload) => {
    assertSignerAddress(address);
    return await viemAccount.signTypedData(payload);
  },
  signPersonalMessage: async (address, message) => {
    assertSignerAddress(address);
    return await viemAccount.signMessage({ message });
  },
};

/**
 * Minimal faithful PerpsPlatformDependencies (mirrors the mm-harness core
 * adapter's buildInfrastructure — read/write paths only touch loggers and
 * formatters).
 *
 * @param storage - Backing map for `diskCache`; without it storage is a no-op.
 * @returns Infrastructure object.
 */
function buildInfrastructure(
  storage?: Map<string, string>,
): PerpsPlatformDependencies {
  const noop = (): undefined => undefined;
  return {
    logger: {
      error: (error: unknown, meta?: unknown) =>
        process.stderr.write(
          `[lighter-e2e][error] ${String((error as Error)?.message ?? error)}${meta ? ` ${JSON.stringify(meta)}` : ''}\n`,
        ),
    },
    debugLogger: {
      log: (message: unknown, meta?: unknown) =>
        process.stderr.write(
          `[lighter-e2e] ${String(message)}${meta ? ` ${JSON.stringify(meta)}` : ''}\n`,
        ),
    },
    metrics: {
      trackEvent: noop,
      isEnabled: () => false,
      trackPerpsEvent: noop,
    },
    performance: { now: () => Date.now() },
    tracer: {
      trace: noop,
      endTrace: noop,
      setMeasurement: noop,
      addBreadcrumb: noop,
    },
    streamManager: {
      pauseChannel: noop,
      resumeChannel: noop,
      clearAllChannels: noop,
    },
    featureFlags: { validateVersionGated: () => undefined },
    marketDataFormatters: {
      formatVolume: (value: number) => `$${value}`,
      formatPerpsFiat: (value: number) => `$${value}`,
      formatPercentage: (value: number) => `${value}%`,
      priceRangesUniversal: [],
    },
    cacheInvalidator: { invalidate: noop, invalidateAll: noop },
    diskCache: storage
      ? {
          getItem: async (key: string) => storage.get(key) ?? null,
          getItemSync: (key: string) => storage.get(key) ?? null,
          setItem: async (key: string, value: string) => {
            storage.set(key, value);
          },
          removeItem: async (key: string) => {
            storage.delete(key);
          },
        }
      : {
          getItem: async () => null,
          getItemSync: () => null,
          setItem: async () => undefined,
          removeItem: async () => undefined,
        },
    rewards: { getPerpsDiscountForAccount: async () => null },
    accountSigner,
  } as unknown as PerpsPlatformDependencies;
}

/**
 * Build a PerpsController messenger whose selected account is the e2e viem
 * account, the way a client without a KeyringController wires it.
 *
 * @returns The PerpsController-namespaced messenger.
 */
function buildSelectedAccountMessenger(): PerpsControllerMessenger {
  const root = new Messenger<
    MockAnyNamespace,
    MessengerActions<PerpsControllerMessenger>,
    MessengerEvents<PerpsControllerMessenger>
  >({ namespace: MOCK_ANY_NAMESPACE });
  const messenger: PerpsControllerMessenger = new Messenger({
    namespace: 'PerpsController',
    parent: root,
  });
  root.registerActionHandler('AccountsController:getSelectedAccount', () => ({
    id: 'lighter-e2e-account',
    address: viemAccount.address,
    type: 'eip155:eoa',
    metadata: {
      name: 'Lighter e2e',
      importTime: 0,
      keyring: { type: 'HD Key Tree' },
    },
    options: {},
    methods: [],
    scopes: ['eip155:0'],
  }));
  root.delegate({
    actions: ['AccountsController:getSelectedAccount'],
    messenger,
  });
  return messenger;
}

/**
 * Assign summary fields onto the phase result (indirection keeps
 * require-atomic-updates satisfied for post-await assignments).
 *
 * @param target - Phase result accumulator.
 * @param fields - Summary fields to record.
 */
function record(target: PhaseResult, fields: Record<string, unknown>): void {
  Object.assign(target, fields);
}

function check(
  result: PhaseResult,
  name: string,
  ok: boolean,
  detail?: string,
): void {
  result.checks.push({ name, ok, ...(detail ? { detail } : {}) });
  process.stdout.write(
    `${ok ? 'PASS' : 'FAIL'}: ${name}${detail ? ` — ${detail}` : ''}\n`,
  );
  if (!ok) {
    result.ok = false;
  }
}

async function poll<Value>(
  label: string,
  fetcher: () => Promise<Value>,
  predicate: (value: Value) => boolean,
  timeoutMs = 30_000,
  intervalMs = 1500,
): Promise<Value> {
  const startedAt = Date.now();
  let last: Value = await fetcher();
  while (!predicate(last)) {
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error(`Timed out polling: ${label}`);
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, intervalMs));
    last = await fetcher();
  }
  return last;
}

// ============================================================================
// Phases
// ============================================================================

/**
 * Offline signer validation: WASM loads in Node, the client-injected key is
 * stable, and auth/order signatures are produced. No account mutation.
 *
 * @param result - Phase result accumulator.
 */
async function phaseSignOnly(result: PhaseResult): Promise<void> {
  const bridge = await createE2eSignerBridge();
  check(result, 'wasm loads in node', true);

  const client = new LighterClientService(buildInfrastructure(), {
    isTestnet: true,
  });
  const { nonce } = await client.getNextNonce(ACCOUNT_INDEX, API_KEY_INDEX);

  const created = await bridge.createClient({
    chainId: LIGHTER_TESTNET_CHAIN_ID,
    accountIndex: ACCOUNT_INDEX,
    nonce,
    apiKeyIndex: API_KEY_INDEX,
  });
  check(
    result,
    'createClient returns 80-hex venue pubkey',
    Boolean(created.success) && /^[0-9a-f]{80}$/u.test(created.pk),
    created.error,
  );
  check(
    result,
    'ChangePubKey body matches documented template',
    typeof created.body === 'string' &&
      created.body.includes('Register Lighter Account') &&
      created.body.includes(created.pk) &&
      created.body.includes('Only sign this message for a trusted client!'),
  );
  result.venuePublicKey = created.pk;

  const token = await bridge.execute({
    function: '_createAuthToken',
    params: [ACCOUNT_INDEX, API_KEY_INDEX],
  });
  check(
    result,
    'auth token minted with future deadline',
    typeof token.token === 'string' &&
      token.token.length > 0 &&
      token.deadline > Math.floor(Date.now() / 1000),
    token.error,
  );

  const signed = await bridge.execute({
    function: '_signCreateOrder',
    params: [
      ACCOUNT_INDEX,
      1,
      424242,
      '100',
      '900000',
      0,
      0,
      1,
      0,
      '0',
      -1,
      nonce,
    ],
  });
  const parsedTx = signed.txInfo ? JSON.parse(signed.txInfo) : null;
  check(
    result,
    'order signature produced (txInfo has venue Sig)',
    Boolean(parsedTx) &&
      typeof parsedTx.Sig === 'string' &&
      parsedTx.Sig.length > 0,
    signed.error,
  );
  // PINNED SIGNER IDENTITY CONTRACT (round-18): the signing RESULT
  // carries the tx hash; txInfo is the marshaled wire payload with
  // Nonce and ExpiredAt but NEVER the hash. The provider's dispatch
  // ledger depends on exactly this shape.
  check(
    result,
    'signing RESULT carries a hex txHash',
    typeof signed.txHash === 'string' &&
      /^(0x)?[0-9a-fA-F]{8,128}$/u.test(signed.txHash),
    signed.error,
  );
  check(
    result,
    'txInfo carries wire Nonce and ExpiredAt but NO txHash field',
    Boolean(parsedTx) &&
      typeof parsedTx.Nonce === 'number' &&
      typeof parsedTx.ExpiredAt === 'number' &&
      parsedTx.ExpiredAt > Date.now() &&
      parsedTx.txHash === undefined,
    signed.error,
  );
}

/**
 * Register the derived venue key on the testnet account via ChangePubKey
 * (personal_sign injection path), then prove it landed via /apikeys.
 *
 * @param result - Phase result accumulator.
 */
async function phaseRegister(result: PhaseResult): Promise<void> {
  const bridge = await createE2eSignerBridge();
  const provider = new LighterProvider({
    isTestnet: true,
    platformDependencies: buildInfrastructure(),
    messenger: buildSelectedAccountMessenger(),
    signerBridge: bridge,
    lighterAuthConfig: {
      accountIndex: ACCOUNT_INDEX,
      apiKeyIndex: API_KEY_INDEX,
    },
  });

  const ready = await provider.isReadyToTrade();
  check(result, 'provider isReadyToTrade', ready.ready, ready.error);
  check(
    result,
    'authenticated address matches L1 account',
    ready.authenticatedAddress?.toLowerCase() ===
      viemAccount.address.toLowerCase(),
  );

  // Independent read-back: the registered pubkey at our slot must equal the
  // client-injected signer key.
  const client = new LighterClientService(buildInfrastructure(), {
    isTestnet: true,
  });
  const { nonce } = await client.getNextNonce(ACCOUNT_INDEX, API_KEY_INDEX);
  const created = await bridge.createClient({
    chainId: LIGHTER_TESTNET_CHAIN_ID,
    accountIndex: ACCOUNT_INDEX,
    nonce,
    apiKeyIndex: API_KEY_INDEX,
  });

  const keys = await poll(
    'apikeys shows derived venue key',
    async () => await client.getApiKeys(ACCOUNT_INDEX, API_KEY_INDEX),
    (response) =>
      response.apiKeys.some(
        (key) =>
          key.apiKeyIndex === API_KEY_INDEX && key.publicKey === created.pk,
      ),
    60_000,
  );
  check(
    result,
    'venue key registered at api key slot (strict pubkey equality)',
    keys.apiKeys.some(
      (key) =>
        key.apiKeyIndex === API_KEY_INDEX && key.publicKey === created.pk,
    ),
  );
  result.venuePublicKey = created.pk;
  result.accountIndex = ACCOUNT_INDEX;
  result.apiKeyIndex = API_KEY_INDEX;
}

/**
 * Register a locally generated key into a free slot, then replace it with a
 * second local key through `getReplaceableKeyIndices`: the provider signs the
 * replacement with the slot nonce, records it in the nonce ledger and pending
 * record, and the new key then signs an authenticated venue read. Two more
 * providers sharing that storage then race to replace the slot holding the
 * second key: one must replace it with a single nonce, the other must take a
 * free slot, and neither may fail. All keys are random, as a browser session
 * key is. Each run leaves keys in two free slots of the account.
 *
 * @param result - Phase result accumulator.
 */
async function phaseReplaceKey(result: PhaseResult): Promise<void> {
  const pendingWrites: string[] = [];
  const storage = new (class extends Map<string, string> {
    override set(key: string, value: string): this {
      if (key.startsWith('lighterKeyRegistration:')) {
        pendingWrites.push(value);
      }
      return super.set(key, value);
    }
  })();
  const client = new LighterClientService(buildInfrastructure(), {
    isTestnet: true,
  });
  type RegisteredKey = { apiKeyIndex: number; publicKey: string };
  const registeredKeys = async (): Promise<RegisteredKey[]> =>
    (await client.getApiKeys(ACCOUNT_INDEX)).apiKeys.map((key) => ({
      apiKeyIndex: key.apiKeyIndex,
      publicKey: key.publicKey.replace(/^0x/u, '').toLowerCase(),
    }));
  const before = await registeredKeys();
  const occupied = new Set(before.map((key) => key.apiKeyIndex));
  const freeSlots = Array.from(
    {
      length:
        LIGHTER_MAX_TRADING_API_KEY_INDEX -
        LIGHTER_MIN_TRADING_API_KEY_INDEX +
        1,
    },
    (_, index) => LIGHTER_MAX_TRADING_API_KEY_INDEX - index,
  ).filter((index) => !occupied.has(index));
  // The replacement takes one free slot and the losing racer another.
  check(
    result,
    'two free trading slots exist before any write',
    freeSlots.length >= 2,
    `${freeSlots.length} free`,
  );
  if (freeSlots.length < 2) {
    return;
  }
  const slot = freeSlots[0];

  // Reports only slots its own key was registered in, as the hook requires.
  const localKeyBridge = async (
    replaceable: (keys: RegisteredKey[]) => number[],
  ): Promise<{
    bridge: LighterSignerBridge;
    publicKey: string;
    replaceCalls: number[][];
    registeredSlots: number[];
  }> => {
    const base = await createNodeWasmBridge(WASM_DIR, {
      clientSeed: randomBytes(32).toString('hex'),
    });
    const { pk } = await base.createClient({
      chainId: LIGHTER_TESTNET_CHAIN_ID,
      accountIndex: ACCOUNT_INDEX,
      nonce: 0,
      apiKeyIndex: slot,
    });
    const registeredSlots: number[] = [];
    const replaceCalls: number[][] = [];
    const bridge: LighterSignerBridge = {
      ...base,
      execute: async <Operation extends LighterSignerOperation>(
        call: LighterWasmCall<Operation>,
      ): Promise<LighterSignerResult<Operation>> => {
        if (call.function === '_signChangePubKey') {
          registeredSlots.push(Number(call.params[3]));
        }
        return await base.execute(call);
      },
      getRecoverableKeyIndices: async ({ apiKeyIndices }) =>
        apiKeyIndices.filter((index) => registeredSlots.includes(index)),
      getReplaceableKeyIndices: async ({ apiKeys }) => {
        const slots = replaceable(apiKeys);
        replaceCalls.push(slots);
        return slots;
      },
    };
    return { bridge, publicKey: pk, replaceCalls, registeredSlots };
  };
  const holding =
    (publicKey: string) =>
    (keys: RegisteredKey[]): number[] =>
      keys
        .filter((key) => key.publicKey === publicKey)
        .map((key) => key.apiKeyIndex);
  const connect = async (
    bridge: LighterSignerBridge,
  ): Promise<{
    provider: LighterProvider;
    ready: Awaited<ReturnType<LighterProvider['prepareTradingWallet']>>;
  }> => {
    const provider = new LighterProvider({
      isTestnet: true,
      platformDependencies: buildInfrastructure(storage),
      messenger: buildSelectedAccountMessenger(),
      signerBridge: bridge,
      lighterAuthConfig: { accountIndex: ACCOUNT_INDEX, apiKeyIndex: slot },
    });
    return { provider, ready: await provider.prepareTradingWallet() };
  };
  const nonceAt = async (apiKeyIndex = slot): Promise<number> =>
    (await client.getNextNonce(ACCOUNT_INDEX, apiKeyIndex)).nonce;
  const recordsNonce = (raw: string | undefined, nonce: number): boolean => {
    const ledger = JSON.parse(raw ?? 'null') as {
      consumedFloor?: number;
      entries?: { nonce: number }[];
    } | null;
    return (
      (ledger?.consumedFloor ?? 0) > nonce ||
      (ledger?.entries ?? []).some((entry) => entry.nonce === nonce)
    );
  };
  const keyIn = (keys: RegisteredKey[], apiKeyIndex: number): string | null =>
    keys.find((key) => key.apiKeyIndex === apiKeyIndex)?.publicKey ?? null;

  const first = await localKeyBridge(() => []);
  const nonceBefore = await nonceAt();
  const a = await connect(first.bridge);
  check(
    result,
    'key A registers into the free slot',
    a.ready.ready,
    a.ready.error,
  );
  await a.provider.disconnect();
  const afterA = await registeredKeys();
  check(
    result,
    'venue shows key A in the slot',
    keyIn(afterA, slot) === first.publicKey,
  );
  const nonceAfterA = await nonceAt();

  const second = await localKeyBridge(holding(first.publicKey));
  const b = await connect(second.bridge);
  check(
    result,
    'key B replaces key A through the provider',
    b.ready.ready,
    b.ready.error,
  );
  const afterB = await registeredKeys();
  const nonceAfterB = await nonceAt();
  const pendingRecords = pendingWrites.map(
    (value) => JSON.parse(value) as Record<string, unknown>,
  );
  const proof = {
    hookListedOnlyTheSlot:
      JSON.stringify(second.replaceCalls) === JSON.stringify([[slot]]),
    replacedInPlace: keyIn(afterB, slot) === second.publicKey,
    noExtraSlot: afterB.length === afterA.length,
    slotNonceAdvanced: nonceAfterB > nonceAfterA,
    // The replacement signed with the slot nonce key A left behind.
    nonceLedgerRecorded: recordsNonce(
      storage.get(`lighterNonceLedger:testnet:${ACCOUNT_INDEX}:${slot}`),
      nonceAfterA,
    ),
    pendingRecordWrittenWithReplacedKey: pendingRecords.some(
      (pending) =>
        pending.apiKeyIndex === slot &&
        pending.publicKey === second.publicKey &&
        pending.replacedPublicKey === first.publicKey,
    ),
    pendingRecordCleared: [...storage.keys()].every(
      (key) => !key.startsWith('lighterKeyRegistration:'),
    ),
    replacementSignedAuthenticatedRead: false,
    concurrent: {
      bothReady: false,
      oneReplacementOfTheSlot: false,
      slotNonceAdvancedByOne: false,
      noFailedSubmission: false,
    },
  };
  check(
    result,
    'bridge was asked once and listed only the slot holding key A',
    proof.hookListedOnlyTheSlot,
    JSON.stringify(second.replaceCalls),
  );
  check(result, 'venue shows key B in the same slot', proof.replacedInPlace);
  check(
    result,
    'replacement used no extra slot',
    proof.noExtraSlot,
    `${afterA.length} -> ${afterB.length}`,
  );
  check(
    result,
    'slot nonce advanced past the replacement',
    proof.slotNonceAdvanced,
    `${nonceAfterA} -> ${nonceAfterB}`,
  );
  check(
    result,
    'nonce ledger recorded the replacement nonce',
    proof.nonceLedgerRecorded,
  );
  check(
    result,
    'pending record named the replaced key',
    proof.pendingRecordWrittenWithReplacedKey,
  );
  check(result, 'no pending registration left', proof.pendingRecordCleared);

  // The venue verifies the auth token key B signs for this read.
  const orders = await b.provider.getOpenOrders();
  proof.replacementSignedAuthenticatedRead = Array.isArray(orders);
  check(
    result,
    'key B signs an authenticated venue read',
    proof.replacementSignedAuthenticatedRead,
  );
  await b.provider.disconnect();

  // Both new keys may replace only the slot holding key B.
  const third = await localKeyBridge(holding(second.publicKey));
  const fourth = await localKeyBridge(holding(second.publicKey));
  const [raceC, raceD] = await Promise.all([
    connect(third.bridge),
    connect(fourth.bridge),
  ]);
  await Promise.all([raceC.provider.disconnect(), raceD.provider.disconnect()]);
  const afterRace = await registeredKeys();
  const nonceAfterRace = await nonceAt();
  const racers = [third, fourth];
  const winner = racers.find((racer) => racer.registeredSlots.includes(slot));
  proof.concurrent = {
    bothReady: raceC.ready.ready && raceD.ready.ready,
    oneReplacementOfTheSlot:
      racers.filter((racer) => racer.registeredSlots.includes(slot)).length ===
        1 && keyIn(afterRace, slot) === winner?.publicKey,
    slotNonceAdvancedByOne: nonceAfterRace === nonceAfterB + 1,
    noFailedSubmission: racers.every(
      (racer) => racer.registeredSlots.length === 1,
    ),
  };
  check(
    result,
    'both concurrent setups end ready',
    proof.concurrent.bothReady,
    [raceC.ready.error, raceD.ready.error].filter(Boolean).join('; '),
  );
  check(
    result,
    'exactly one concurrent setup replaced the slot',
    proof.concurrent.oneReplacementOfTheSlot,
    JSON.stringify(racers.map((racer) => racer.registeredSlots)),
  );
  check(
    result,
    'the race moved the slot nonce by exactly one',
    proof.concurrent.slotNonceAdvancedByOne,
    `${nonceAfterB} -> ${nonceAfterRace}`,
  );
  check(
    result,
    'each concurrent setup signed exactly one registration',
    proof.concurrent.noFailedSubmission,
  );
  record(result, {
    slot,
    nonce: {
      before: nonceBefore,
      afterA: nonceAfterA,
      afterB: nonceAfterB,
      afterRace: nonceAfterRace,
    },
    slotsInUse: { before: before.length, afterRace: afterRace.length },
    keyA: first.publicKey,
    keyB: second.publicKey,
    raceSlots: racers.map((racer) => racer.registeredSlots),
    proof,
  });
}

/**
 * Place a REAL resting limit order on testnet through LighterProvider,
 * prove it is visible via the authenticated open-orders read, cancel it,
 * prove it is gone.
 *
 * @param result - Phase result accumulator.
 */
async function phaseOrderLifecycle(result: PhaseResult): Promise<void> {
  const bridge = await createE2eSignerBridge();
  const provider = new LighterProvider({
    isTestnet: true,
    platformDependencies: buildInfrastructure(),
    messenger: buildSelectedAccountMessenger(),
    signerBridge: bridge,
    lighterAuthConfig: {
      accountIndex: ACCOUNT_INDEX,
      apiKeyIndex: API_KEY_INDEX,
    },
  });

  const init = await provider.initialize();
  check(
    result,
    'provider initializes with live markets',
    init.success,
    init.error,
  );

  const markets = await provider.getMarkets();
  const market = markets.find((entry) => entry.name === MARKET);
  check(result, `market ${MARKET} exists on testnet`, Boolean(market));
  if (!market) {
    return;
  }

  const client = new LighterClientService(buildInfrastructure(), {
    isTestnet: true,
  });
  const details = await client.getOrderBookDetails();
  const detail = details.orderBookDetails.find(
    (entry) => entry.symbol === MARKET,
  );
  const lastPrice = detail?.lastTradePrice ?? 0;
  check(result, 'live last trade price available', lastPrice > 0);

  // Resting far below the market so the limit order cannot fill.
  const meta = (await client.getOrderBooks()).find(
    (entry) => entry.symbol === MARKET,
  );
  if (!meta) {
    check(result, 'market metadata available', false);
    return;
  }
  const priceDecimals = meta.supportedPriceDecimals;
  const restingPrice = Number(
    (lastPrice * 0.6).toFixed(Math.max(priceDecimals, 0)),
  );
  const size = computeLighterMinOrderSize(meta, restingPrice);

  const placed = await provider.placeOrder({
    symbol: MARKET,
    isBuy: true,
    size: String(size),
    orderType: 'limit',
    price: String(restingPrice),
  });
  check(result, 'placeOrder succeeds', Boolean(placed.success), placed.error);
  result.placedOrder = { price: restingPrice, size, orderId: placed.orderId };

  // The resting order must become visible through the authenticated read.
  let restingOrderId: string | null = null;
  const matchesOurs = (
    orders: Awaited<ReturnType<typeof provider.getOpenOrders>>,
  ): boolean =>
    orders.some((order) => {
      const priceMatches =
        Math.abs(parseFloat(order.price) - restingPrice) <
        10 ** -Math.max(priceDecimals - 1, 0);
      if (order.symbol === MARKET && order.side === 'buy' && priceMatches) {
        restingOrderId = order.orderId;
        return true;
      }
      return false;
    });

  await poll(
    'open orders shows the resting order',
    async () => await provider.getOpenOrders(),
    matchesOurs,
    45_000,
  );
  check(
    result,
    'resting order visible in open orders',
    restingOrderId !== null,
  );
  result.restingOrderId = restingOrderId;

  if (!restingOrderId) {
    return;
  }

  const canceled = await provider.cancelOrder({
    orderId: restingOrderId,
    symbol: MARKET,
  });
  check(result, 'cancelOrder succeeds', canceled.success, canceled.error);

  await poll(
    'open orders no longer shows the order',
    async () => await provider.getOpenOrders(),
    (orders) => !orders.some((order) => order.orderId === restingOrderId),
    45_000,
  );
  check(result, 'order gone after cancel', true);
}

/**
 * Abstraction-path proof: a real PerpsController (headless messenger pair,
 * same wiring as the mm-harness core adapter) with the Lighter provider
 * enabled through providerCredentials surfaces Lighter markets through the
 * aggregated provider with providerId stamping.
 *
 * @param result - Phase result accumulator.
 */
async function phaseController(result: PhaseResult): Promise<void> {
  const { PerpsController } = await import('../../src/PerpsController.js');
  const messenger = buildSelectedAccountMessenger();

  const controller = new PerpsController({
    messenger,
    state: { isTestnet: true, activeProvider: 'aggregated' },
    clientConfig: {
      providerCredentials: {
        lighter: {
          enabled: true,
          accountIndexTestnet: ACCOUNT_INDEX,
          apiKeyIndex: API_KEY_INDEX,
        },
      },
    },
    infrastructure: buildInfrastructure(),
    deferEligibilityCheck: true,
  } as never);

  await controller.init();
  check(result, 'controller initializes with aggregated provider', true);

  const markets = await controller.getMarkets();
  const lighterMarkets = (markets ?? []).filter(
    (market: { providerId?: string }) => market.providerId === 'lighter',
  );
  const hyperliquidMarkets = (markets ?? []).filter(
    (market: { providerId?: string }) => market.providerId === 'hyperliquid',
  );
  check(
    result,
    'aggregated getMarkets returns lighter-stamped markets',
    lighterMarkets.length > 0,
    `lighter=${lighterMarkets.length} hyperliquid=${hyperliquidMarkets.length}`,
  );
  check(
    result,
    'aggregation preserves other providers (hyperliquid present)',
    hyperliquidMarkets.length > 0,
  );
  result.lighterMarketCount = lighterMarkets.length;
  result.hyperliquidMarketCount = hyperliquidMarkets.length;

  await controller.disconnect?.();
}

/**
 * Prove the price-stream subscription surface: subscribeToPrices polls the
 * live testnet REST feed and fans out repeated PriceUpdate cycles.
 *
 * @param result - Phase result accumulator.
 */
async function phasePriceStream(result: PhaseResult): Promise<void> {
  const provider = new LighterProvider({
    isTestnet: true,
    platformDependencies: buildInfrastructure(),
    lighterAuthConfig: {},
  });

  const cycles: { count: number; btcPrice: string | undefined }[] = [];
  const unsubscribe = provider.subscribeToPrices({
    symbols: [],
    callback: (updates) => {
      cycles.push({
        count: updates.length,
        btcPrice: updates.find((update) => update.symbol === 'BTC')?.price,
      });
    },
  });

  // Immediate snapshot + at least two poll cycles (5s interval).
  const deadline = Date.now() + 20_000;
  while (cycles.length < 3 && Date.now() < deadline) {
    await new Promise((resolveSleep) => setTimeout(resolveSleep, 500));
  }
  unsubscribe();
  await provider.disconnect();

  check(
    result,
    'price stream emitted at least 3 cycles (snapshot + live updates)',
    cycles.length >= 3,
    `cycles=${cycles.length}`,
  );
  check(
    result,
    'every cycle carries live markets',
    cycles.every((cycle) => cycle.count > 0),
  );
  // The first cycle is the full channel snapshot; later cycles are partial
  // per-market deltas, so BTC is only guaranteed in the snapshot.
  check(
    result,
    'BTC price present and numeric in the snapshot cycle',
    cycles[0]?.btcPrice !== undefined &&
      Number.isFinite(parseFloat(cycles[0].btcPrice)) &&
      parseFloat(cycles[0].btcPrice) > 0,
    `snapshotBtc=${cycles[0]?.btcPrice}`,
  );
  check(
    result,
    'every BTC price seen is numeric and positive',
    cycles.every(
      (cycle) =>
        cycle.btcPrice === undefined ||
        (Number.isFinite(parseFloat(cycle.btcPrice)) &&
          parseFloat(cycle.btcPrice) > 0),
    ),
  );
  result.priceStreamCycles = cycles.length;
  result.priceStreamBtcPrices = cycles.map((cycle) => cycle.btcPrice);
}

/**
 * Prove the account stream (user_stats WS channel): live collateral and
 * portfolio value for the configured testnet account.
 *
 * @param result - Phase result accumulator.
 */
async function phaseAccountStream(result: PhaseResult): Promise<void> {
  const provider = new LighterProvider({
    isTestnet: true,
    platformDependencies: buildInfrastructure(),
    messenger: buildSelectedAccountMessenger(),
    lighterAuthConfig: {
      accountIndex: ACCOUNT_INDEX,
      apiKeyIndex: API_KEY_INDEX,
    },
  });

  const emissions: { totalBalance: string; spendableBalance: string }[] = [];
  const unsubscribe = provider.subscribeToAccount({
    callback: (account) => {
      if (account) {
        emissions.push({
          totalBalance: account.totalBalance,
          spendableBalance: account.spendableBalance,
        });
      }
    },
  });

  const deadline = Date.now() + 20_000;
  while (emissions.length < 1 && Date.now() < deadline) {
    await new Promise((resolveSleep) => setTimeout(resolveSleep, 500));
  }
  unsubscribe();
  await provider.disconnect();

  check(
    result,
    'account stream emitted at least one AccountState',
    emissions.length >= 1,
    `emissions=${emissions.length}`,
  );
  const first = emissions[0];
  check(
    result,
    'live total balance is numeric and positive',
    first !== undefined && parseFloat(first.totalBalance) > 0,
    `totalBalance=${first?.totalBalance}`,
  );
  check(
    result,
    'live spendable balance is numeric and non-negative',
    first !== undefined && parseFloat(first.spendableBalance) >= 0,
    `spendableBalance=${first?.spendableBalance}`,
  );
  result.accountEmissions = emissions.length;
  result.accountFirstEmission = first;
}

/**
 * Prove the positions stream (account_all_positions WS channel): the funded
 * shared testnet account holds live positions the channel must deliver.
 *
 * @param result - Phase result accumulator.
 */
async function phasePositionsStream(result: PhaseResult): Promise<void> {
  const provider = new LighterProvider({
    isTestnet: true,
    platformDependencies: buildInfrastructure(),
    messenger: buildSelectedAccountMessenger(),
    lighterAuthConfig: {
      accountIndex: ACCOUNT_INDEX,
      apiKeyIndex: API_KEY_INDEX,
    },
  });

  const snapshots: { count: number; symbols: string[] }[] = [];
  const unsubscribe = provider.subscribeToPositions({
    callback: (positions) => {
      snapshots.push({
        count: positions.length,
        symbols: positions.map((position) => position.symbol),
      });
    },
  });

  const deadline = Date.now() + 20_000;
  while (snapshots.length < 1 && Date.now() < deadline) {
    await new Promise((resolveSleep) => setTimeout(resolveSleep, 500));
  }
  // Cross-check against the REST read the recipe already trusts.
  const restPositions = await provider.getPositions();
  unsubscribe();
  await provider.disconnect();

  check(
    result,
    'positions stream emitted at least one snapshot',
    snapshots.length >= 1,
    `snapshots=${snapshots.length}`,
  );
  check(
    result,
    'stream snapshot position count matches REST getPositions',
    snapshots[0]?.count === restPositions.length,
    `ws=${snapshots[0]?.count} rest=${restPositions.length}`,
  );
  result.positionsStreamSnapshots = snapshots;
  result.positionsRestCount = restPositions.length;
}

/**
 * Prove the authenticated orders stream (account_all_orders WS channel):
 * subscribe, place a real resting order, watch it arrive over the socket,
 * cancel it, and watch it leave.
 *
 * @param result - Phase result accumulator.
 */
async function phaseOrdersStream(result: PhaseResult): Promise<void> {
  const bridge = await createE2eSignerBridge();
  const provider = new LighterProvider({
    isTestnet: true,
    platformDependencies: buildInfrastructure(),
    messenger: buildSelectedAccountMessenger(),
    signerBridge: bridge,
    lighterAuthConfig: {
      accountIndex: ACCOUNT_INDEX,
      apiKeyIndex: API_KEY_INDEX,
    },
  });
  await provider.initialize();

  const snapshots: string[][] = [];
  const unsubscribe = provider.subscribeToOrders({
    callback: (orders) => {
      snapshots.push(orders.map((order) => order.orderId));
    },
  });
  const waitForStream = async (
    label: string,
    predicate: () => boolean,
  ): Promise<boolean> => {
    const deadline = Date.now() + 45_000;
    while (!predicate() && Date.now() < deadline) {
      await new Promise((resolveSleep) => setTimeout(resolveSleep, 500));
    }
    const ok = predicate();
    check(result, label, ok, `snapshots=${snapshots.length}`);
    return ok;
  };

  await waitForStream(
    'orders stream delivered its snapshot',
    () => snapshots.length >= 1,
  );

  const client = new LighterClientService(buildInfrastructure(), {
    isTestnet: true,
  });
  const details = await client.getOrderBookDetails();
  const lastPrice =
    details.orderBookDetails.find((entry) => entry.symbol === MARKET)
      ?.lastTradePrice ?? 0;
  const meta = (await client.getOrderBooks()).find(
    (entry) => entry.symbol === MARKET,
  );
  if (!meta || lastPrice <= 0) {
    check(result, 'live market metadata available', false);
    unsubscribe();
    await provider.disconnect();
    return;
  }
  const restingPrice = Number(
    (lastPrice * 0.6).toFixed(Math.max(meta.supportedPriceDecimals, 0)),
  );
  const size = computeLighterMinOrderSize(meta, restingPrice);
  const baselineIds = new Set(snapshots.at(-1) ?? []);

  const placed = await provider.placeOrder({
    symbol: MARKET,
    isBuy: true,
    size: String(size),
    orderType: 'limit',
    price: String(restingPrice),
  });
  check(result, 'placeOrder succeeds', Boolean(placed.success), placed.error);

  let streamedOrderId: string | null = null;
  await waitForStream('placed order arrives over the ws stream', () => {
    const latest = snapshots.at(-1) ?? [];
    streamedOrderId =
      latest.find((orderId) => !baselineIds.has(orderId)) ?? null;
    return streamedOrderId !== null;
  });

  if (streamedOrderId) {
    const canceled = await provider.cancelOrder({
      orderId: streamedOrderId,
      symbol: MARKET,
    });
    check(result, 'cancelOrder succeeds', canceled.success, canceled.error);
    const canceledId = streamedOrderId;
    await waitForStream(
      'canceled order leaves the ws stream',
      () => !(snapshots.at(-1) ?? []).includes(canceledId),
    );
  }

  unsubscribe();
  await provider.disconnect();
  record(result, { ordersStreamSnapshots: snapshots.length });
}

/**
 * Prove the candles endpoint: live OHLCV history for the target market with
 * sane values, plus the subscription seed path.
 *
 * @param result - Phase result accumulator.
 */
async function phaseCandles(result: PhaseResult): Promise<void> {
  const provider = new LighterProvider({
    isTestnet: true,
    platformDependencies: buildInfrastructure(),
    lighterAuthConfig: {},
  });

  const data = await provider.fetchHistoricalCandles({
    symbol: MARKET,
    interval: '15m' as never,
    limit: 50,
  });
  check(
    result,
    'historical candles returned a non-empty series',
    data.candles.length > 0,
    `count=${data.candles.length}`,
  );
  const last = data.candles.at(-1);
  check(
    result,
    'last candle has numeric OHLC and close > 0',
    last !== undefined &&
      ['open', 'high', 'low', 'close'].every((key) =>
        Number.isFinite(parseFloat(last[key as keyof typeof last] as string)),
      ) &&
      parseFloat(last.close) > 0,
    `close=${last?.close}`,
  );
  check(
    result,
    'candles are time-ascending',
    data.candles.every(
      (candle, index) =>
        index === 0 || candle.time >= data.candles[index - 1].time,
    ),
  );

  const seeded = await new Promise<number>((resolveSeed) => {
    const unsubscribe = provider.subscribeToCandles({
      symbol: MARKET,
      interval: '15m' as never,
      callback: (candleData) => {
        unsubscribe();
        resolveSeed(candleData.candles.length);
      },
    });
    setTimeout(() => {
      unsubscribe();
      resolveSeed(-1);
    }, 15_000);
  });
  check(
    result,
    'candle subscription seeds with history',
    seeded > 0,
    `seeded=${seeded}`,
  );
  await provider.disconnect();
  record(result, { candleCount: data.candles.length, lastClose: last?.close });
}

/**
 * Prove closePosition + the fills stream together: a real market order opens
 * a tiny position (fill #1 on the account_all_trades stream), closePosition
 * flattens it (fill #2), and the position list ends without the symbol delta.
 *
 * @param result - Phase result accumulator.
 */
async function phaseClosePosition(result: PhaseResult): Promise<void> {
  const bridge = await createE2eSignerBridge();
  const provider = new LighterProvider({
    isTestnet: true,
    platformDependencies: buildInfrastructure(),
    messenger: buildSelectedAccountMessenger(),
    signerBridge: bridge,
    lighterAuthConfig: {
      accountIndex: ACCOUNT_INDEX,
      apiKeyIndex: API_KEY_INDEX,
    },
  });
  await provider.initialize();

  const fills: { side: string; symbol: string }[] = [];
  const unsubscribeFills = provider.subscribeToOrderFills({
    callback: (incoming, isSnapshot) => {
      if (!isSnapshot) {
        fills.push(
          ...incoming.map((fill) => ({ side: fill.side, symbol: fill.symbol })),
        );
      }
    },
  });
  // Allow the trades channel to attach before trading.
  await new Promise((resolveWait) => setTimeout(resolveWait, 3000));

  const startPositions = await provider.getPositions();
  const startSize = parseFloat(
    startPositions.find((entry) => entry.symbol === MARKET)?.size ?? '0',
  );

  const client = new LighterClientService(buildInfrastructure(), {
    isTestnet: true,
  });
  const meta = (await client.getOrderBooks()).find(
    (entry) => entry.symbol === MARKET,
  );
  const lastPrice =
    (await client.getOrderBookDetails()).orderBookDetails.find(
      (entry) => entry.symbol === MARKET,
    )?.lastTradePrice ?? 0;
  if (!meta || lastPrice <= 0) {
    check(result, 'live market metadata available', false);
    unsubscribeFills();
    await provider.disconnect();
    return;
  }
  const size = computeLighterMinOrderSize(meta, lastPrice);

  const opened = await provider.placeOrder({
    symbol: MARKET,
    isBuy: true,
    size: String(size),
    orderType: 'market',
  });
  check(result, 'market order opens', Boolean(opened.success), opened.error);

  await poll(
    'position grows by the opened size',
    async () => await provider.getPositions(),
    (positions) => {
      const current = parseFloat(
        positions.find((entry) => entry.symbol === MARKET)?.size ?? '0',
      );
      return Math.abs(current - startSize - size) < size * 0.2;
    },
    45_000,
  );
  check(result, 'position visible after open', true);

  const closed = await provider.closePosition({
    symbol: MARKET,
    size: String(size),
  });
  check(
    result,
    'closePosition succeeds',
    Boolean(closed.success),
    closed.error,
  );

  await poll(
    'position returns to the starting size',
    async () => await provider.getPositions(),
    (positions) => {
      const current = parseFloat(
        positions.find((entry) => entry.symbol === MARKET)?.size ?? '0',
      );
      return Math.abs(current - startSize) < size * 0.2;
    },
    45_000,
  );
  check(result, 'position flat after close', true);

  await poll(
    'both fills arrive on the account_all_trades stream',
    async () => fills,
    (list) => list.length >= 2,
    30_000,
  );
  check(
    result,
    'fills stream delivered open+close fills',
    fills.length >= 2 && fills.every((fill) => fill.symbol === MARKET),
    `fills=${JSON.stringify(fills)}`,
  );
  unsubscribeFills();
  await provider.disconnect();
  record(result, { fillCount: fills.length });
}

/**
 * Prove the order-book stream: live sorted levels with a sane spread.
 *
 * @param result - Phase result accumulator.
 */
async function phaseOrderBookStream(result: PhaseResult): Promise<void> {
  const provider = new LighterProvider({
    isTestnet: true,
    platformDependencies: buildInfrastructure(),
    lighterAuthConfig: {},
  });

  const books: { bids: number; asks: number; mid: number; spread: number }[] =
    [];
  const unsubscribe = provider.subscribeToOrderBook({
    symbol: MARKET,
    levels: 5,
    callback: (book) => {
      books.push({
        bids: book.bids.length,
        asks: book.asks.length,
        mid: parseFloat(book.midPrice),
        spread: parseFloat(book.spread),
      });
    },
  });
  const deadline = Date.now() + 20_000;
  while (books.length < 3 && Date.now() < deadline) {
    await new Promise((resolveWait) => setTimeout(resolveWait, 500));
  }
  unsubscribe();
  await provider.disconnect();

  check(
    result,
    'order book emitted at least 3 updates',
    books.length >= 3,
    `updates=${books.length}`,
  );
  const first = books[0];
  check(
    result,
    'book has populated bid and ask sides',
    first !== undefined && first.bids > 0 && first.asks > 0,
    `bids=${first?.bids} asks=${first?.asks}`,
  );
  check(
    result,
    'mid price positive and spread non-negative',
    first !== undefined && first.mid > 0 && first.spread >= 0,
    `mid=${first?.mid} spread=${first?.spread}`,
  );
  record(result, { orderBookUpdates: books.length });
}

/**
 * Prove the live candle stream: seeded history plus at least one WS update.
 *
 * @param result - Phase result accumulator.
 */
async function phaseCandlesStream(result: PhaseResult): Promise<void> {
  const provider = new LighterProvider({
    isTestnet: true,
    platformDependencies: buildInfrastructure(),
    lighterAuthConfig: {},
  });

  const emissions: number[] = [];
  const unsubscribe = provider.subscribeToCandles({
    symbol: MARKET,
    interval: '1m' as never,
    callback: (data) => {
      emissions.push(data.candles.length);
    },
  });
  const deadline = Date.now() + 45_000;
  while (emissions.length < 2 && Date.now() < deadline) {
    await new Promise((resolveWait) => setTimeout(resolveWait, 500));
  }
  unsubscribe();
  await provider.disconnect();

  check(
    result,
    'candle stream seeded and delivered at least one live update',
    emissions.length >= 2,
    `emissions=${emissions.length}`,
  );
  check(
    result,
    'seed carries a full history window',
    (emissions[0] ?? 0) >= 50,
    `seedCount=${emissions[0]}`,
  );
  record(result, { candleEmissions: emissions.length });
}

/**
 * Prove editOrder: reprice a real resting order and verify the new price.
 *
 * @param result - Phase result accumulator.
 */
async function phaseEditOrder(result: PhaseResult): Promise<void> {
  const bridge = await createE2eSignerBridge();
  const provider = new LighterProvider({
    isTestnet: true,
    platformDependencies: buildInfrastructure(),
    messenger: buildSelectedAccountMessenger(),
    signerBridge: bridge,
    lighterAuthConfig: {
      accountIndex: ACCOUNT_INDEX,
      apiKeyIndex: API_KEY_INDEX,
    },
  });
  await provider.initialize();

  const client = new LighterClientService(buildInfrastructure(), {
    isTestnet: true,
  });
  const meta = (await client.getOrderBooks()).find(
    (entry) => entry.symbol === MARKET,
  );
  const lastPrice =
    (await client.getOrderBookDetails()).orderBookDetails.find(
      (entry) => entry.symbol === MARKET,
    )?.lastTradePrice ?? 0;
  if (!meta || lastPrice <= 0) {
    check(result, 'live market metadata available', false);
    await provider.disconnect();
    return;
  }
  const priceDecimals = meta.supportedPriceDecimals;
  const restingPrice = Number((lastPrice * 0.6).toFixed(priceDecimals));
  const editedPrice = Number((lastPrice * 0.55).toFixed(priceDecimals));
  // Size for the lower edited price so both prices meet the venue minimum.
  const size = computeLighterMinOrderSize(meta, editedPrice);

  // Track this phase's own order by identity: the shared testnet account may
  // hold other orders near the same prices.
  let clientOrderId: string | undefined;
  let venueOrderId: string | null = null;
  let authToken: string | undefined;
  // Lossless exact-order read: the account-wide open-order read rejects
  // venue IDs beyond the safe-integer range.
  const readOwnOrder = async (): Promise<LighterEditableOrder | undefined> => {
    if (!clientOrderId || !authToken) {
      return undefined;
    }
    const { orders } = await client.getEditableOrders(
      ACCOUNT_INDEX,
      authToken,
      [clientOrderId],
    );
    return orders.find(
      (order) => String(order.clientOrderIndex) === clientOrderId,
    );
  };
  const resolveVenueOrderId = async (): Promise<string | null> => {
    const row = await readOwnOrder();
    return row ? String(row.orderIndex) : null;
  };
  const restsAt = (
    row: LighterEditableOrder | undefined,
    orderId: string,
    price: number,
  ): boolean =>
    row !== undefined &&
    String(row.orderIndex) === orderId &&
    isActiveLighterOrderStatus(row.status) &&
    Math.abs(parseFloat(row.price) - price) < 0.01 * price;

  try {
    try {
      const placed = await provider.placeOrder({
        symbol: MARKET,
        isBuy: true,
        size: String(size),
        orderType: 'limit',
        price: String(restingPrice),
      });
      check(
        result,
        'resting order placed',
        Boolean(placed.success),
        placed.error,
      );
      if (!placed.success || !placed.orderId) {
        return;
      }
      clientOrderId = placed.orderId;
      const token = await bridge.execute({
        function: '_createAuthToken',
        params: [ACCOUNT_INDEX, API_KEY_INDEX],
      });
      authToken = token.token;

      const restingOrderId = String(
        await poll(
          'placed order resolves to a venue order id',
          resolveVenueOrderId,
          (orderId) => orderId !== null,
          45_000,
        ),
      );
      venueOrderId = restingOrderId;
      result.editOrder = { clientOrderId, venueOrderId: restingOrderId };
      await poll(
        'resting order visible',
        readOwnOrder,
        (row) => restsAt(row, restingOrderId, restingPrice),
        45_000,
      );

      const edited = await provider.editOrder({
        orderId: restingOrderId,
        newOrder: {
          symbol: MARKET,
          isBuy: true,
          size: String(size),
          orderType: 'limit',
          price: String(editedPrice),
        },
      });
      check(
        result,
        'editOrder succeeds',
        Boolean(edited.success),
        edited.error,
      );

      // Native modify keeps the venue order id.
      await poll(
        'order shows the edited price',
        readOwnOrder,
        (row) => restsAt(row, restingOrderId, editedPrice),
        45_000,
      );
      check(result, 'edited price visible on the same venue order', true);
    } finally {
      // Clean up whatever this phase placed, including after a failed read.
      venueOrderId ??= await resolveVenueOrderId().catch(() => null);
      if (venueOrderId) {
        const orderId = venueOrderId;
        const cleanup = await cancelExactOrder(
          async () => (await readOwnOrder())?.status,
          async () => await provider.cancelOrder({ orderId, symbol: MARKET }),
        );
        result.editCleanup = cleanup;
        if (cleanup.canceled) {
          check(
            result,
            'cleanup cancel succeeds',
            cleanup.canceled.success,
            cleanup.canceled.error,
          );
        }
        const final = await poll(
          'edited order no longer active',
          readOwnOrder,
          (row) => row !== undefined && !isActiveLighterOrderStatus(row.status),
          45_000,
        );
        result.editFinalStatus = final?.status;
        check(result, 'edited order no longer active (exact read)', true);
      } else if (clientOrderId) {
        check(result, 'placed order resolved for cleanup', false);
      }
    }
  } finally {
    await provider.disconnect();
  }
}

/**
 * Prove the withdraw SIGNING path only — produces a valid signed L2 withdraw
 * without submitting it (no funds move on the shared account).
 *
 * @param result - Phase result accumulator.
 */
async function phaseWithdrawSign(result: PhaseResult): Promise<void> {
  const bridge = await createE2eSignerBridge();
  const client = new LighterClientService(buildInfrastructure(), {
    isTestnet: true,
  });
  const { nonce } = await client.getNextNonce(ACCOUNT_INDEX, API_KEY_INDEX);
  const created = await bridge.createClient({
    chainId: LIGHTER_TESTNET_CHAIN_ID,
    accountIndex: ACCOUNT_INDEX,
    nonce,
    apiKeyIndex: API_KEY_INDEX,
  });
  check(
    result,
    'signer client created',
    Boolean(created.success),
    created.error,
  );

  const signed = await bridge.execute({
    function: '_signWithdraw',
    params: [ACCOUNT_INDEX, 3, 0, '1000000', nonce],
  });
  check(
    result,
    'withdraw transaction signs (1 USDC, NOT submitted)',
    !signed.error &&
      typeof signed.txInfo === 'string' &&
      signed.txInfo.length > 0,
    signed.error,
  );
  record(result, { withdrawTxInfoLength: signed.txInfo?.length });
}

/**
 * Prove mainnet read paths: full market catalog, live WS prices, candles.
 * Read-only — no account, no writes.
 *
 * @param result - Phase result accumulator.
 */
async function phaseMainnetReads(result: PhaseResult): Promise<void> {
  const provider = new LighterProvider({
    isTestnet: false,
    platformDependencies: buildInfrastructure(),
    lighterAuthConfig: {},
  });

  const markets = await provider.getMarkets();
  check(
    result,
    'mainnet serves a large active perp catalog (>=100 markets)',
    markets.length >= 100,
    `markets=${markets.length}`,
  );

  const cycles: number[] = [];
  const unsubscribe = provider.subscribeToPrices({
    symbols: [],
    callback: (updates) => {
      cycles.push(updates.length);
    },
  });
  const deadline = Date.now() + 20_000;
  while (cycles.length < 3 && Date.now() < deadline) {
    await new Promise((resolveWait) => setTimeout(resolveWait, 500));
  }
  unsubscribe();
  check(
    result,
    'mainnet WS price stream delivers snapshot + live updates',
    cycles.length >= 3,
    `cycles=${cycles.length}`,
  );
  check(
    result,
    'mainnet snapshot covers the catalog',
    (cycles[0] ?? 0) >= 100,
    `snapshotSize=${cycles[0]}`,
  );

  const candles = await provider.fetchHistoricalCandles({
    symbol: 'BTC',
    interval: '15m' as never,
    limit: 30,
  });
  check(
    result,
    'mainnet candles return live history',
    candles.candles.length >= 20 &&
      parseFloat(candles.candles.at(-1)?.close ?? '0') > 0,
    `count=${candles.candles.length} close=${candles.candles.at(-1)?.close}`,
  );
  await provider.disconnect();
  record(result, {
    mainnetMarkets: markets.length,
    mainnetSnapshotSize: cycles[0],
  });
}

/**
 * Prove the authenticated history reads: trade fills, user funding payments,
 * and PnL records for the funded shared account.
 *
 * @param result - Phase result accumulator.
 */
async function phaseHistoryReads(result: PhaseResult): Promise<void> {
  const bridge = await createE2eSignerBridge();
  const provider = new LighterProvider({
    isTestnet: true,
    platformDependencies: buildInfrastructure(),
    messenger: buildSelectedAccountMessenger(),
    signerBridge: bridge,
    lighterAuthConfig: {
      accountIndex: ACCOUNT_INDEX,
      apiKeyIndex: API_KEY_INDEX,
    },
  });
  await provider.initialize();

  const fills = await provider.getOrderFills({ limit: 20 });
  check(
    result,
    'trade history returns fills with sane fields',
    fills.length > 0 &&
      fills.every(
        (fill) =>
          parseFloat(fill.price) > 0 &&
          parseFloat(fill.size) > 0 &&
          (fill.side === 'buy' || fill.side === 'sell'),
      ),
    `fills=${fills.length}`,
  );
  const funding = await provider.getFunding();
  check(
    result,
    'funding history returns signed USDC flows with rates',
    funding.length > 0 &&
      funding.every(
        (entry) =>
          Number.isFinite(parseFloat(entry.amountUsd)) &&
          entry.timestamp > 1_700_000_000_000,
      ),
    `fundings=${funding.length}`,
  );
  await provider.disconnect();
  record(result, { fillCount: fills.length, fundingCount: funding.length });
}

/**
 * Prove the parity history surface: historical order lifecycle, user
 * deposit/withdrawal history, the non-funding ledger, and the bridge
 * routes cross-checked against the venue's live layer1BasicInfo.
 *
 * @param result - Phase result accumulator.
 */
async function phaseParityHistory(result: PhaseResult): Promise<void> {
  const bridge = await createE2eSignerBridge();
  const provider = new LighterProvider({
    isTestnet: true,
    platformDependencies: buildInfrastructure(),
    messenger: buildSelectedAccountMessenger(),
    signerBridge: bridge,
    lighterAuthConfig: {
      accountIndex: ACCOUNT_INDEX,
      apiKeyIndex: API_KEY_INDEX,
    },
  });
  await provider.initialize();

  const orders = await provider.getOrders();
  const historical = orders.filter((order) => order.status !== 'open');
  check(
    result,
    'getOrders surfaces historical lifecycle (filled/canceled states)',
    orders.length > 0 && historical.length > 0,
    `orders=${orders.length} historical=${historical.length}`,
  );

  const history = await provider.getUserHistory();
  check(
    result,
    'getUserHistory returns deposits and withdrawals, newest first',
    history.some((item) => item.type === 'deposit') &&
      history.some((item) => item.type === 'withdrawal') &&
      history.every(
        (item, index) =>
          index === 0 || history[index - 1].timestamp >= item.timestamp,
      ),
    `items=${history.length}`,
  );

  const ledger = await provider.getUserNonFundingLedgerUpdates();
  check(
    result,
    'non-funding ledger merges deposits/withdrawals/transfers with signed flows',
    ledger.length > 0 &&
      ledger.some((update) => update.delta.type.startsWith('transfer')) &&
      ledger.some((update) => (update.delta.usdc ?? '').startsWith('-')),
    `updates=${ledger.length}`,
  );

  const [depositRoute] = provider.getDepositRoutes();
  const [withdrawalRoute] = provider.getWithdrawalRoutes();
  const live = convertKeysToCamelCase(
    await (
      await fetch('https://api.testnet.lighter.xyz/api/v1/layer1BasicInfo')
    ).json(),
  ) as {
    contractAddresses: { name: string; address: string }[];
  };
  const liveBridge = live.contractAddresses.find(
    (entry) => entry.name === 'ZkLighterContract',
  )?.address;
  check(
    result,
    'withdrawal route matches the live bridge and transfer-only deposits are disabled',
    !depositRoute &&
      Boolean(withdrawalRoute) &&
      withdrawalRoute.contractAddress.toLowerCase() ===
        (liveBridge ?? '').toLowerCase() &&
      withdrawalRoute.assetId.includes('erc20:'),
    `route=${withdrawalRoute?.contractAddress} live=${liveBridge}`,
  );
  await provider.disconnect();
  record(result, {
    orderCount: orders.length,
    historicalCount: historical.length,
    historyCount: history.length,
    ledgerCount: ledger.length,
    bridgeContract: withdrawalRoute?.contractAddress,
  });
}

/**
 * Prove the connection-state surface over the real venue WebSocket:
 * subscribe → connecting→connected transitions, live reads of the state,
 * a manual reconnect() cycle that resumes price flow, and teardown.
 *
 * @param result - Phase result accumulator.
 */
async function phaseConnectionState(result: PhaseResult): Promise<void> {
  const provider = new LighterProvider({
    isTestnet: true,
    platformDependencies: buildInfrastructure(),
    messenger: buildSelectedAccountMessenger(),
    lighterAuthConfig: {
      accountIndex: ACCOUNT_INDEX,
      apiKeyIndex: API_KEY_INDEX,
    },
  });
  await provider.initialize();

  const transitions: string[] = [];
  const unsubscribeState = provider.subscribeToConnectionState(
    (state, attempt) => {
      transitions.push(`${state}:${attempt}`);
    },
  );

  // Held for the whole phase so one-shot waiters below never drop the last
  // subscriber (which would tear the stream down between checks).
  const releaseHold = provider.subscribeToPrices({
    symbols: [MARKET],
    callback: () => undefined,
  });

  const waitForPrice = (): Promise<void> =>
    new Promise((resolvePrice, rejectPrice) => {
      const timer = setTimeout(
        () => rejectPrice(new Error('no price update within 30s')),
        30_000,
      );
      const unsubscribePrices = provider.subscribeToPrices({
        symbols: [MARKET],
        callback: (updates) => {
          if (updates.length > 0) {
            clearTimeout(timer);
            unsubscribePrices();
            resolvePrice();
          }
        },
      });
    });

  await waitForPrice();
  check(
    result,
    'stream reports connecting → connected on subscribe',
    transitions.some((entry) => entry.startsWith('connecting')) &&
      transitions.some((entry) => entry.startsWith('connected')),
    transitions.join(','),
  );
  check(
    result,
    'getWebSocketConnectionState reads connected while streaming',
    provider.getWebSocketConnectionState() === 'connected',
    provider.getWebSocketConnectionState(),
  );

  const before = transitions.length;
  await provider.reconnect();
  await waitForPrice();
  const afterReconnect = transitions.slice(before);
  check(
    result,
    'manual reconnect cycles disconnected → connected and price flow resumes',
    afterReconnect.some((entry) => entry.startsWith('disconnected')) &&
      afterReconnect.some((entry) => entry.startsWith('connected')),
    afterReconnect.join(','),
  );

  unsubscribeState();
  releaseHold();
  await provider.disconnect();
  check(
    result,
    'disconnect tears the stream down to disconnected',
    provider.getWebSocketConnectionState() === 'disconnected',
    provider.getWebSocketConnectionState(),
  );
  record(result, { transitions });
}

/**
 * Prove position TP/SL: open a tiny position, attach an OCO TP/SL pair,
 * verify both trigger orders appear, remove them, and close the position.
 *
 * @param result - Phase result accumulator.
 */
async function phaseTpsl(result: PhaseResult): Promise<void> {
  const bridge = await createE2eSignerBridge();
  const provider = new LighterProvider({
    isTestnet: true,
    platformDependencies: buildInfrastructure(),
    messenger: buildSelectedAccountMessenger(),
    signerBridge: bridge,
    lighterAuthConfig: {
      accountIndex: ACCOUNT_INDEX,
      apiKeyIndex: API_KEY_INDEX,
    },
  });
  await provider.initialize();

  const client = new LighterClientService(buildInfrastructure(), {
    isTestnet: true,
  });
  const meta = (await client.getOrderBooks()).find(
    (entry) => entry.symbol === MARKET,
  );
  const lastPrice =
    (await client.getOrderBookDetails()).orderBookDetails.find(
      (entry) => entry.symbol === MARKET,
    )?.lastTradePrice ?? 0;
  if (!meta || lastPrice <= 0) {
    check(result, 'live market metadata available', false);
    await provider.disconnect();
    return;
  }
  const size = computeLighterMinOrderSize(meta, lastPrice);
  const startSize = parseFloat(
    (await provider.getPositions()).find((entry) => entry.symbol === MARKET)
      ?.size ?? '0',
  );

  const opened = await provider.placeOrder({
    symbol: MARKET,
    isBuy: true,
    size: String(size),
    orderType: 'market',
  });
  check(result, 'position opens', Boolean(opened.success), opened.error);
  await poll(
    'position visible',
    async () => await provider.getPositions(),
    (positions) =>
      Math.abs(
        parseFloat(
          positions.find((entry) => entry.symbol === MARKET)?.size ?? '0',
        ) -
          startSize -
          size,
      ) <
      size * 0.2,
    45_000,
  );

  const tpPrice = Number(
    (lastPrice * 1.5).toFixed(meta.supportedPriceDecimals),
  );
  const slPrice = Number(
    (lastPrice * 0.5).toFixed(meta.supportedPriceDecimals),
  );
  const attached = await provider.updatePositionTPSL({
    symbol: MARKET,
    takeProfitPrice: String(tpPrice),
    stopLossPrice: String(slPrice),
  });
  check(
    result,
    'OCO TP/SL pair submits',
    Boolean(attached.success),
    attached.error,
  );

  await poll(
    'both trigger orders visible in open orders',
    async () => await provider.getOpenOrders(),
    (orders) =>
      orders.filter((order) => order.symbol === MARKET && order.isTrigger)
        .length >= 2,
    45_000,
  );
  check(result, 'TP and SL trigger orders visible', true);

  // REPLACEMENT while triggers exist: proves the venue accepts creating
  // the new reduce-only protection BEFORE the old triggers are cancelled
  // (create-first ordering), and that the old pair is cancelled after.
  const replacementTpPrice = Number(
    (lastPrice * 1.6).toFixed(meta.supportedPriceDecimals),
  );
  const replacementSlPrice = Number(
    (lastPrice * 0.4).toFixed(meta.supportedPriceDecimals),
  );
  const replaced = await provider.updatePositionTPSL({
    symbol: MARKET,
    takeProfitPrice: String(replacementTpPrice),
    stopLossPrice: String(replacementSlPrice),
  });
  check(
    result,
    'TP/SL replacement (create-before-cancel) submits',
    Boolean(replaced.success),
    replaced.error,
  );
  // Trigger orders report the ±5% protection execution price in `price`;
  // the user-facing TP/SL level is `triggerPrice` — assert on that.
  const triggerNear = (
    order: { triggerPrice?: string },
    target: number,
  ): boolean =>
    order.triggerPrice !== undefined &&
    Math.abs(parseFloat(order.triggerPrice) - target) < lastPrice * 0.01;
  await poll(
    'replacement settles to exactly the new TP+SL pair with the old pair gone',
    async () => await provider.getOpenOrders(),
    (orders) => {
      const triggers = orders.filter(
        (order) => order.symbol === MARKET && order.isTrigger,
      );
      // Strict: BOTH replacement trigger levels present, BOTH old levels
      // absent, and nothing else — "two triggers + some new TP" could
      // false-pass as new TP + old SL after a partial cancellation.
      return (
        triggers.length === 2 &&
        triggers.some((order) => triggerNear(order, replacementTpPrice)) &&
        triggers.some((order) => triggerNear(order, replacementSlPrice)) &&
        !triggers.some((order) => triggerNear(order, tpPrice)) &&
        !triggers.some((order) => triggerNear(order, slPrice))
      );
    },
    90_000,
  );
  check(
    result,
    'both old triggers cancelled after both replacements created',
    true,
  );

  const removed = await provider.updatePositionTPSL({ symbol: MARKET });
  check(
    result,
    'TP/SL removal succeeds',
    Boolean(removed.success),
    removed.error,
  );
  await poll(
    'trigger orders gone',
    async () => await provider.getOpenOrders(),
    (orders) =>
      orders.filter((order) => order.symbol === MARKET && order.isTrigger)
        .length === 0,
    45_000,
  );
  check(result, 'trigger orders removed', true);

  // SINGLE-trigger contract: a lone SL must submit as an ordinary
  // CreateOrder trigger (the venue rejects CreateGroupedOrders with
  // grouping type 0), and a single->single replacement must land on the
  // new trigger with the old one gone.
  const singleSlPrice = Number(
    (lastPrice * 0.45).toFixed(meta.supportedPriceDecimals),
  );
  const singleAttached = await provider.updatePositionTPSL({
    symbol: MARKET,
    stopLossPrice: String(singleSlPrice),
  });
  check(
    result,
    'single SL submits as ordinary trigger order',
    Boolean(singleAttached.success),
    singleAttached.error,
  );
  await poll(
    'single SL trigger visible at its trigger level',
    async () => await provider.getOpenOrders(),
    (orders) => {
      const triggers = orders.filter(
        (order) => order.symbol === MARKET && order.isTrigger,
      );
      return triggers.length === 1 && triggerNear(triggers[0], singleSlPrice);
    },
    45_000,
  );
  const singleTpPrice = Number(
    (lastPrice * 1.55).toFixed(meta.supportedPriceDecimals),
  );
  const singleReplaced = await provider.updatePositionTPSL({
    symbol: MARKET,
    takeProfitPrice: String(singleTpPrice),
  });
  check(
    result,
    'single TP replaces single SL (create-before-cancel)',
    Boolean(singleReplaced.success),
    singleReplaced.error,
  );
  await poll(
    'single replacement settles to exactly the new TP with the old SL gone',
    async () => await provider.getOpenOrders(),
    (orders) => {
      const triggers = orders.filter(
        (order) => order.symbol === MARKET && order.isTrigger,
      );
      // count===1 alone could false-pass as the OLD SL surviving a failed
      // create/cancel pair; the sole trigger must be the NEW TP level.
      return (
        triggers.length === 1 &&
        triggerNear(triggers[0], singleTpPrice) &&
        !triggerNear(triggers[0], singleSlPrice)
      );
    },
    90_000,
  );
  check(result, 'single-trigger replacement settled on the new TP', true);
  const singleRemoved = await provider.updatePositionTPSL({ symbol: MARKET });
  check(
    result,
    'single trigger removal succeeds',
    Boolean(singleRemoved.success),
    singleRemoved.error,
  );

  const closed = await provider.closePosition({
    symbol: MARKET,
    size: String(size),
  });
  check(
    result,
    'cleanup close succeeds',
    Boolean(closed.success),
    closed.error,
  );
  await poll(
    'position back to start',
    async () => await provider.getPositions(),
    (positions) =>
      Math.abs(
        parseFloat(
          positions.find((entry) => entry.symbol === MARKET)?.size ?? '0',
        ) - startSize,
      ) <
      size * 0.2,
    45_000,
  );
  await provider.disconnect();
}

/**
 * Prove margin + leverage at protocol level: switch SOL to isolated 10x via
 * UpdateLeverage, open a position, add then remove isolated margin via
 * updateMargin, close, and restore cross 20x.
 *
 * @param result - Phase result accumulator.
 */
async function phaseMarginLeverage(result: PhaseResult): Promise<void> {
  const bridge = await createE2eSignerBridge();
  const provider = new LighterProvider({
    isTestnet: true,
    platformDependencies: buildInfrastructure(),
    messenger: buildSelectedAccountMessenger(),
    signerBridge: bridge,
    lighterAuthConfig: {
      accountIndex: ACCOUNT_INDEX,
      apiKeyIndex: API_KEY_INDEX,
    },
  });
  await provider.initialize();
  const client = new LighterClientService(buildInfrastructure(), {
    isTestnet: true,
  });
  const meta = (await client.getOrderBooks()).find(
    (entry) => entry.symbol === MARKET,
  );
  const lastPrice =
    (await client.getOrderBookDetails()).orderBookDetails.find(
      (entry) => entry.symbol === MARKET,
    )?.lastTradePrice ?? 0;
  if (!meta || lastPrice <= 0) {
    check(result, 'live market metadata available', false);
    await provider.disconnect();
    return;
  }

  const signLeverage = async (
    imfHundredths: number,
    marginMode: number,
  ): Promise<void> => {
    const { nonce } = await client.getNextNonce(ACCOUNT_INDEX, API_KEY_INDEX);
    const signed = await bridge.execute({
      function: '_signUpdateLeverage',
      params: [ACCOUNT_INDEX, meta.marketId, imfHundredths, marginMode, nonce],
    });
    if (signed.error) {
      throw new Error(signed.error);
    }
    await client.sendTx(20, signed.txInfo);
  };

  // Ensure the WASM signer client exists before raw bridge calls.
  await provider.isReadyToTrade();
  // Isolated 10x → IMF 10% → hundredths = 1000.
  await signLeverage(1000, 1);
  check(result, 'UpdateLeverage (isolated 10x) accepted', true);

  const size = computeLighterMinOrderSize(meta, lastPrice);
  const opened = await provider.placeOrder({
    symbol: MARKET,
    isBuy: true,
    size: String(size),
    orderType: 'market',
  });
  check(
    result,
    'isolated position opens',
    Boolean(opened.success),
    opened.error,
  );

  const readPosition = async (): Promise<{
    imf: string;
    size: number;
  } | null> => {
    const accounts = await client.getAccountByIndex(ACCOUNT_INDEX);
    const position = accounts.accounts?.[0]?.positions?.find(
      (entry) => entry.marketId === meta.marketId,
    );
    if (position?.initialMarginFraction === undefined) {
      return null;
    }
    return {
      imf: position.initialMarginFraction,
      size: parseFloat(position.position),
    };
  };
  await poll(
    'position readable with isolated 10x margin fraction',
    readPosition,
    (position) => position !== null && parseFloat(position.imf) === 10,
    45_000,
  );
  check(result, 'position shows 10% initial margin fraction (10x)', true);

  const added = await provider.updateMargin({ symbol: MARKET, amount: '2' });
  check(
    result,
    'updateMargin add accepted',
    Boolean(added.success),
    added.error,
  );
  // Let the margin addition settle before drawing it back down.
  await new Promise((resolveWait) => setTimeout(resolveWait, 5000));
  const removedMargin = await provider.updateMargin({
    symbol: MARKET,
    amount: '-1',
  });
  check(
    result,
    'updateMargin remove accepted',
    Boolean(removedMargin.success),
    removedMargin.error,
  );

  const closed = await provider.closePosition({ symbol: MARKET });
  check(
    result,
    'cleanup close succeeds',
    Boolean(closed.success),
    closed.error,
  );
  await poll(
    'position flat',
    readPosition,
    (position) => position === null || position.size === 0,
    45_000,
  );
  // Restore cross 20x (IMF 5% → 500).
  await signLeverage(500, 0);
  check(result, 'leverage restored to cross 20x', true);
  await provider.disconnect();
}

// ============================================================================
// Main
// ============================================================================

async function main(): Promise<void> {
  await mkdir(OUT_DIR, { recursive: true });
  const result: PhaseResult = { phase: PHASE, ok: true, checks: [] };

  try {
    switch (PHASE) {
      case 'sign-only':
        await phaseSignOnly(result);
        break;
      case 'register':
        await phaseRegister(result);
        break;
      case 'replace-key':
        await phaseReplaceKey(result);
        break;
      case 'order-lifecycle':
        await phaseOrderLifecycle(result);
        break;
      case 'controller':
        await phaseController(result);
        break;
      case 'price-stream':
        await phasePriceStream(result);
        break;
      case 'account-stream':
        await phaseAccountStream(result);
        break;
      case 'positions-stream':
        await phasePositionsStream(result);
        break;
      case 'orders-stream':
        await phaseOrdersStream(result);
        break;
      case 'candles':
        await phaseCandles(result);
        break;
      case 'close-position':
        await phaseClosePosition(result);
        break;
      case 'order-book-stream':
        await phaseOrderBookStream(result);
        break;
      case 'candles-stream':
        await phaseCandlesStream(result);
        break;
      case 'edit-order':
        await phaseEditOrder(result);
        break;
      case 'withdraw-sign':
        await phaseWithdrawSign(result);
        break;
      case 'mainnet-reads':
        await phaseMainnetReads(result);
        break;
      case 'history-reads':
        await phaseHistoryReads(result);
        break;
      case 'parity-history':
        await phaseParityHistory(result);
        break;
      case 'connection-state':
        await phaseConnectionState(result);
        break;
      case 'tpsl':
        await phaseTpsl(result);
        break;
      case 'margin-leverage':
        await phaseMarginLeverage(result);
        break;
      default:
        throw new Error(`Unknown phase: ${PHASE}`);
    }
  } catch (error) {
    check(result, `${PHASE} completed without exception`, false, String(error));
  }

  await writeFile(
    join(OUT_DIR, `${PHASE}.json`),
    JSON.stringify(result, null, 2),
  );
  process.stdout.write(
    `${result.ok ? 'PHASE_PASS' : 'PHASE_FAIL'}: ${PHASE} (${result.checks.filter((entry) => entry.ok).length}/${result.checks.length} checks)\n`,
  );
  process.exitCode = result.ok ? 0 : 1;
}

main().catch((error) => {
  process.stderr.write(`FATAL: ${String(error)}\n`);
  process.exitCode = 1;
});
