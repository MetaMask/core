# Agent Spec: Provider-Owned Lighter Deposit and Withdraw Builders (TAT-5016)

## Problem Statement

Clients integrating Lighter deposits and withdrawals currently embed Lighter-specific Ethereum L1 protocol details directly in UI/confirmation code. Specifically, MetaMask Mobile's Confirmations layer hardcodes the ZkLighter L1 `deposit(address,uint16,uint8,uint256)` ABI and selector, the L1 USDC deposit asset index (`3`, distinct from Lighter's L2 withdraw asset index `1`), the perps route type (`0`), mainnet USDC approve-plus-deposit calldata encoding, Lighter's CAIP-19 asset identifier (`lighter:mainnet/perps:usdc`), and deposit amount re-encoding.

Because this protocol knowledge lives in one client rather than in `@metamask/perps-controller`'s Lighter provider:

- Any client that wants to deposit into or withdraw from Lighter must duplicate low-level venue protocol details.
- Protocol updates (contract addresses, asset indices, route types, calldata encoding) cannot be shipped centrally through `@metamask/perps-controller`.
- Confirmations code is entangled with Lighter protocol internals instead of treating Perps venues uniformly.

## Solution

Move all Lighter L1 deposit and withdraw protocol data construction into `@metamask/perps-controller`, owned by the Lighter provider and exposed through `PerpsController`.

The controller returns pure, discriminated-union data descriptors describing the protocol calls, chain, and required assets. Clients remain responsible for MetaMask-specific transaction lifecycle concerns—such as assigning `TransactionType`, wrapping calls in an EIP-7702 batch, selecting `networkClientId` / `origin`, and swapping pending confirmations in `ApprovalController`.

## User Stories

1. As a client developer building a first-time Lighter USDC deposit confirmation, I want to request a deposit descriptor for an L1 address and USDC base-unit amount with `accountExists: false`, so that I receive the exact Ethereum mainnet `approve` and `deposit` calls plus the required mainnet USDC asset without encoding any Lighter ABI myself.
2. As a client developer building a Lighter USDC deposit confirmation for an existing Lighter account, I want to request a deposit descriptor with `accountExists: true`, so that I receive an empty call list and a required asset tagged with Lighter's CAIP-19 perps USDC asset identifier (`lighter:mainnet/perps:usdc`).
3. As a client developer narrowing the returned deposit descriptor in TypeScript, I want the descriptor to be a discriminated union (`accountCreation` vs `existingAccount`), so that the compiler guarantees the `[approve, deposit]` tuple is present only on account-creation deposits and Lighter's `assetId` is present on existing-account deposits.
4. As a client developer building a Lighter withdrawal confirmation, I want to request a withdraw required-asset descriptor for a USDC token address and amount, so that MetaMask Pay treats the Lighter perps USDC balance as the source asset without hardcoding Lighter's CAIP-19 asset identifier in the client.
5. As a client developer updating a Lighter deposit confirmation when the user edits the deposit amount, I want to pass the existing nested calls, sender address, and new human-readable USDC amount to the controller, so that I receive updated `approve` and `deposit` calldata indexed to the matching nested calls.
6. As a client developer updating a Lighter deposit confirmation for an existing account (no calldata), I want the amount re-encoding operation to recognize that there are no calls to rewrite and return an empty update list, so that only the required asset amount is updated.
7. As a client developer updating a confirmation that has a Lighter `deposit` call without a preceding `approve` call, I want the amount re-encoding operation to return only the updated `deposit` call at its index, so that partial batches are still handled safely.
8. As a client developer handling a non-Lighter confirmation or a confirmation missing a valid sender address, I want the amount re-encoding operation to signal that it does not apply, so that the generic token-transfer amount updater can run instead.
9. As a client developer handling an invalid or negative human-readable deposit amount, I want the amount re-encoding operation to return an empty update list without throwing, so that transient user input does not crash the amount screen.
10. As a client developer checking whether an open Lighter deposit confirmation creates a new Lighter account, I want a controller helper that inspects the confirmation's nested calls for Lighter's L1 `deposit` selector, so that I can apply first-deposit rules (such as the 90% balance cap) without hardcoding Lighter's function selector.
11. As a Perps controller maintainer, I want the Lighter L1 deposit asset index (`3`) to be kept distinct at both the constant and type level from Lighter's L2 withdraw asset index (`1`), so that it is impossible to accidentally encode an ETH deposit that reverts on L1.
12. As a Perps controller maintainer, I want Lighter calldata encoding to use `@metamask/abi-utils` rather than `viem`, so that `@metamask/perps-controller` adds no new runtime dependency.
13. As a Perps controller maintainer, I want `PerpsController` to stay free of runtime `@metamask/transaction-controller` enums (`TransactionType`) and EIP-7702 batch encoding, so that protocol construction and MetaMask transaction submission remain decoupled.
14. As a Perps controller maintainer, I want the Lighter builders to be accessible from `PerpsController` regardless of whether HyperLiquid, Lighter, or aggregated mode is active (as long as Lighter is registered), so that Confirmations works identically from any Perps home state.
15. As a Perps controller maintainer, I want requests routed to an unregistered Lighter provider to fail closed with `PROVIDER_NOT_FOUND`, so that calls never silently fall back to another venue.
16. As a client developer consuming `@metamask/perps-controller`, I want Lighter deposit constants (USDC decimals, first-deposit cap percentage, CAIP-19 perps USDC asset ID, L1 deposit asset index, perps route type) exported from the package's public API and tracked in the public API snapshot, so that clients share a single source of truth.

## Implementation Decisions

- **Pure protocol data only (no `TransactionType`, no EIP-7702 batching, no UI orchestration):** Core constructs only Lighter L1 protocol data (`calls`, `requiredAsset`, `chainId`). Clients compose that data with `TransactionType` (`perpsLighterDeposit` vs `perpsLighterDepositAndOrder` share identical Lighter calldata), EIP-7702 batch wrapping, `networkClientId`, `origin`, and `ApprovalController` replacement.
- **Discriminated-union deposit descriptor** (encoding the contract precisely):

```ts
type LighterEvmCall = {
  to: Hex;
  data: Hex;
  value: '0x0';
};

type LighterRequiredAsset = {
  address: Hex;
  amount: Hex;
  standard: 'erc20';
};

type LighterDepositDescriptor =
  | {
      kind: 'accountCreation';
      chainId: 'eip155:1';
      calls: readonly [LighterEvmCall, LighterEvmCall]; // [approve, deposit]
      requiredAsset: LighterRequiredAsset;
    }
  | {
      kind: 'existingAccount';
      chainId: 'eip155:1';
      calls: readonly [];
      requiredAsset: LighterRequiredAsset & {
        assetId: typeof LIGHTER_USDC_ASSET_ID;
      };
    };
```

- **Distinct L1 vs L2 asset index constants:** Keep the L1 deposit USDC asset index (`3`) and perps route type (`0`) separate from `LIGHTER_USDC_ASSET_INDEX` (`1`, used on L2 withdrawals). Do not reuse the L2 constant in L1 calldata encoding.
- **ABI encoding via `@metamask/abi-utils`:** Encode ERC-20 `approve(address,uint256)` (`0x095ea7b3`) and ZkLighter `deposit(address,uint16,uint8,uint256)` (`0x8a857083`) using `@metamask/abi-utils` and `@metamask/utils`, following the same pattern as existing ERC-20 transfer encoding in the package. Do not import `viem` in runtime source code.
- **Package architecture & code rules compliance:**
  - Place Lighter deposit/withdraw builder logic in a dedicated module under the Lighter provider namespace, not as top-level helpers in the provider or controller classes.
  - Place new shared input/output types in a dedicated topic type module rather than appending to the barrel types file.
  - Every new controller action and optional `PerpsProvider` method takes a single named parameter object (never positional arguments) and returns an object (never a bare array or primitive).
  - Controller action methods only forward the call to the registered Lighter provider (staying within the 25-line action body rule) and reject with `PROVIDER_NOT_FOUND` when Lighter is not registered.
  - New `PerpsProvider` methods are optional so existing provider mocks and non-Lighter providers remain compatible without breaking changes.
  - Regenerate messenger action types and update the public API snapshot.
- **Amount re-encoding input/output contract:** Accept a plain, client-agnostic representation of the confirmation's sender address, top-level data, nested calls, and human-readable amount string (not `TransactionMeta`), and return a discriminated or structured object indicating whether Lighter handling applied and the indexed calldata updates (`matched: false` vs `matched: true, updates: Array<{ nestedTransactionIndex: number; transactionData: Hex }>`).
- **Bridge config source of truth:** Read mainnet bridge contract and USDC contract addresses from `LIGHTER_BRIDGE_CONFIG.mainnet`.

## Testing Decisions

### Primary Testing Seam

**Use the existing `PerpsController` public API seam (with a registered `LighterProvider` instance) as the single primary seam.**

- This is the highest seam in `@metamask/perps-controller` and the exact boundary clients (Mobile Confirmations, Perps UI, Extension) call via messenger actions and controller methods.
- Because the builders are pure protocol calculations with no network, WebSocket, or WASM signer dependency, testing through `PerpsController` exercises the full stack—controller routing (direct HyperLiquid, direct Lighter, aggregated, and unregistered Lighter), provider delegation, and ABI encoding—with zero internal mocking.
- Keep one narrow golden-fixture unit test directly verifying byte-for-byte ABI encoding against decoded `approve` and `deposit` parameters (using `viem`'s `decodeFunctionData` in test code only, where `viem` is already a devDependency), matching Mobile's existing `lighter-usdc-deposit.test.ts` vectors.

### What Makes a Good Test Here

- Assert only external behavior: exact returned descriptor shapes, decoded ABI function names and arguments, byte-for-byte calldata equality with the golden vectors, `assetId` presence/absence per discriminated union branch, and `PROVIDER_NOT_FOUND` when Lighter is unregistered.
- Do not assert internal helper call counts or private provider state.
- Cover all edge cases on amount re-encoding and account-creation detection: both `approve` and `deposit` present, `deposit` without `approve`, existing-account deposit with no calldata, non-Lighter transaction, missing/invalid sender address, zero/negative/non-numeric amounts, and decimal truncation (floor to 6 decimals).
- Run the package's existing architecture test suite, messenger action-type check, and public API snapshot check as part of verification.

### Prior Art in the Codebase

- Cross-venue routed `PerpsController` tests (testing registered Lighter access while HyperLiquid or aggregated mode is active, and `PROVIDER_NOT_FOUND` when unregistered).
- Existing `LighterProvider` pure utility and transfer tests in the package test suite.
- Mobile's existing `lighter-usdc-deposit.test.ts` golden test vectors for `approve` and `deposit` calldata and amount re-encoding cases.

## Out of Scope

- **Lighter account-existence lookup & confirmed balance state:** Covered separately by `TAT-4782` (already merged on `main`) and `TAT-5017` (confirmed balance and account state selectors).
- **Client confirmation orchestration:** `TransactionType` mapping (`perps-lighter-transaction-type.ts`), EIP-7702 batch wrapping, `ApprovalController` replacement (`replacePerpsTransaction`, `replacePerpsWithdrawBatch`), HyperLiquid snapshot restoration, and reading entered USDC amounts from `TransactionPayController` stay in Mobile.
- **Generalizing `DepositService` / advertising `LighterProvider.getDepositRoutes()`:** Deferred until `DepositService` supports multi-call provider builders across venues (tracked as an open question on `TAT-5016`).
- **Removing the existing type-only `@metamask/transaction-controller` import** in the controller messenger types (unrelated to Lighter).
- **Mobile adoption PR:** Updating MetaMask Mobile (`metamask-mobile#41647` and Perps UI withdraw confirmation) to consume the released `@metamask/perps-controller` package and delete local Lighter calldata files happens in the paired Mobile PRs validated against a Core preview build.

## Further Notes

- **Client validation mandate:** Core changes for `TAT-5016` (paired with `TAT-5017` in a single Core PR) must be published as a preview build and validated end-to-end against MetaMask Mobile (`#41647` + Perps Mobile follow-up) before merging Core.
- **Related tickets:** `TAT-3442` (Lighter Mobile v1.0 epic), `TAT-5016` (this spec), `TAT-5017` (confirmed balance & account state), `TAT-4375` (Confirmations screens).
