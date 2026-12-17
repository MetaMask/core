import type { Hex } from '@metamask/byte-utils';

import type { Token } from '../legacy-state-types.js';
import type { EvmAssetWithMarketData } from '../token-prices-service/abstract-token-prices-service.js';

export type NotFoundTokenDisplayData = {
  found: false;
  chainId: Hex;
  address: string;
  currency: string;
};

export type FoundTokenDisplayData = {
  found: true;
  chainId: Hex;
  address: string;
  currency: string;
  token: Token;
  price: EvmAssetWithMarketData<Hex, string> | null;
};

export type TokenDisplayData = NotFoundTokenDisplayData | FoundTokenDisplayData;
