import { describe, expect, it } from 'vitest';

import {
  getDefaultNativeAssetBalance,
  getZeroAssetBalance,
  getZeroNativeAssetBalance,
  getZeroTokenAssetBalance,
} from './getZeroAssetBalance.js';

const STELLAR_PUBNET = 'stellar:pubnet';
const STELLAR_TESTNET = 'stellar:testnet';
const XRPL_MAINNET = 'xrpl:0';
const STELLAR_NATIVE_ZERO = {
  amount: '0',
  metadata: {
    minimumReserveBalance: '0',
    spendableBalance: '0',
  },
};
const XRPL_NATIVE_ZERO = {
  amount: '0',
  metadata: {
    minimumReserveBalance: '0',
    spendableBalance: '0',
  },
};
const STELLAR_TOKEN_ZERO = {
  amount: '0',
  metadata: {
    authorized: false,
    limit: '0',
    sponsored: false,
  },
};
const XRPL_TOKEN_ZERO = {
  amount: '0',
  metadata: {
    limit: '0',
  },
};

describe('getZeroNativeAssetBalance', () => {
  it('seeds Stellar natives with zero spendable and reserve metadata', () => {
    expect(getZeroNativeAssetBalance(STELLAR_PUBNET)).toStrictEqual(
      STELLAR_NATIVE_ZERO,
    );
    expect(getZeroNativeAssetBalance(STELLAR_TESTNET)).toStrictEqual(
      STELLAR_NATIVE_ZERO,
    );
  });

  it('seeds XRPL natives with zero spendable and reserve metadata', () => {
    expect(getZeroNativeAssetBalance(XRPL_MAINNET)).toStrictEqual(
      XRPL_NATIVE_ZERO,
    );
  });

  it('seeds other natives as a plain zero amount', () => {
    expect(getZeroNativeAssetBalance('eip155:1')).toStrictEqual({
      amount: '0',
    });
    expect(
      getZeroNativeAssetBalance('solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'),
    ).toStrictEqual({ amount: '0' });
  });
});

describe('getZeroTokenAssetBalance', () => {
  it('seeds Stellar tokens with empty trustline metadata', () => {
    expect(getZeroTokenAssetBalance(STELLAR_PUBNET)).toStrictEqual(
      STELLAR_TOKEN_ZERO,
    );
    expect(getZeroTokenAssetBalance(STELLAR_TESTNET)).toStrictEqual(
      STELLAR_TOKEN_ZERO,
    );
  });

  it('seeds XRPL tokens with empty IOU limit metadata', () => {
    expect(getZeroTokenAssetBalance(XRPL_MAINNET)).toStrictEqual(
      XRPL_TOKEN_ZERO,
    );
  });

  it('seeds other tokens as a plain zero amount', () => {
    expect(getZeroTokenAssetBalance('eip155:1')).toStrictEqual({
      amount: '0',
    });
    expect(
      getZeroTokenAssetBalance('solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'),
    ).toStrictEqual({ amount: '0' });
  });
});

describe('getZeroAssetBalance', () => {
  it('routes Stellar natives from NATIVE_ASSETS to the native zero', () => {
    expect(getZeroAssetBalance('stellar:pubnet/slip44:148')).toStrictEqual(
      STELLAR_NATIVE_ZERO,
    );
  });

  it('routes XRPL natives from NATIVE_ASSETS to the native zero', () => {
    expect(getZeroAssetBalance('xrpl:0/slip44:144')).toStrictEqual(
      XRPL_NATIVE_ZERO,
    );
  });

  it('routes Stellar trustlines to the token zero', () => {
    expect(
      getZeroAssetBalance(
        'stellar:pubnet/asset:USDC-GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
      ),
    ).toStrictEqual(STELLAR_TOKEN_ZERO);
  });

  it('routes XRPL IOUs to the token zero', () => {
    expect(
      getZeroAssetBalance(
        'xrpl:0/token:USD.rPEPPER7kfTD9w2To4CQk6UCfuHM9c6GDY',
      ),
    ).toStrictEqual(XRPL_TOKEN_ZERO);
  });

  it('routes other natives and tokens to a plain zero amount', () => {
    expect(getZeroAssetBalance('eip155:1/slip44:60')).toStrictEqual({
      amount: '0',
    });
    expect(
      getZeroAssetBalance(
        'eip155:1/erc20:0x6B175474E89094C44Da98b954EedeAC495271d0F',
      ),
    ).toStrictEqual({ amount: '0' });
  });
});

describe('getDefaultNativeAssetBalance', () => {
  it('seeds Stellar natives with zero spendable and reserve metadata', () => {
    expect(
      getDefaultNativeAssetBalance('stellar:pubnet/slip44:148'),
    ).toStrictEqual(STELLAR_NATIVE_ZERO);
  });

  it('seeds XRPL natives with zero spendable and reserve metadata', () => {
    expect(getDefaultNativeAssetBalance('xrpl:0/slip44:144')).toStrictEqual(
      XRPL_NATIVE_ZERO,
    );
  });

  it('seeds other natives as a plain zero amount', () => {
    expect(
      getDefaultNativeAssetBalance(
        'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/slip44:501',
      ),
    ).toStrictEqual({ amount: '0' });
    expect(getDefaultNativeAssetBalance('eip155:1/slip44:60')).toStrictEqual({
      amount: '0',
    });
  });
});
