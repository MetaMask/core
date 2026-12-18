import type {
  DeFiPositionsController,
  NftController,
  RatesController,
} from '@metamask/assets-controllers';
import type { Hex } from '@metamask/byte-utils';

type ConstructorOptions<
  Controller extends abstract new (...args: never) => unknown,
> = ConstructorParameters<Controller>[0];

/**
 * Per-instance options for the wallet's `AssetsContractController`.
 */
export type AssetsContractControllerInstanceOptions = {
  /**
   * The chain the controller starts on, until the selected network is read.
   * Defaults to Ethereum mainnet.
   */
  chainId?: Hex;
};

/**
 * Per-instance options for the wallet's `DeFiPositionsController`. Every
 * field falls back to the controller's own default.
 */
export type DeFiPositionsControllerInstanceOptions = Omit<
  ConstructorOptions<typeof DeFiPositionsController>,
  'messenger'
>;

/**
 * Per-instance options for the wallet's `NftController`. Every field falls
 * back to the controller's own default.
 */
export type NftControllerInstanceOptions = Omit<
  ConstructorOptions<typeof NftController>,
  'messenger' | 'state'
>;

/**
 * Per-instance options for the wallet's `NftDetectionController`.
 * `addNfts`, `removeNft` and `getNftState` are wired to `NftController`
 * through the messenger.
 */
export type NftDetectionControllerInstanceOptions = {
  /**
   * Whether NFT detection is disabled.
   *
   * When omitted, `NftDetectionController.init` sets this from the persisted
   * `useNftDetection` preference (`disabled` is `!useNftDetection`).
   */
  disabled?: boolean;
};

/**
 * Per-instance options for the wallet's `RatesController`. Every field falls
 * back to the controller's own default; `includeUsdRate` defaults to `false`.
 */
export type RatesControllerInstanceOptions = Partial<
  Omit<ConstructorOptions<typeof RatesController>, 'messenger' | 'state'>
>;
