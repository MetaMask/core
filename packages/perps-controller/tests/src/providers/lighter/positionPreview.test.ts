import { describe, expect, it } from 'vitest';

import { classifyPositionModify } from '../../../../src/internal/positionModifyPreview.js';
import { previewLighterPositionModify } from '../../../../src/providers/lighter/positionPreview.js';
import type { PositionModifyPreviewParams } from '../../../../src/types/index.js';

const add: PositionModifyPreviewParams = {
  position: {
    symbol: 'BTC',
    size: '1',
    entryPrice: '1000',
    positionValue: '1000',
    marginUsed: '100',
    liquidationPrice: null,
    leverage: { type: 'cross', value: 10 },
    maxLeverage: 50,
  },
  feeAmountUsd: 0,
  direction: 'long',
  size: '1',
  price: '1000',
  leverage: 10,
};

describe('Lighter liquidation classification', () => {
  it.each([
    {
      name: 'negative maintenance',
      maintenanceMargin: -1,
      accountValue: 10000,
      maintenanceFraction: 0.01,
    },
    {
      name: 'non-finite equity',
      maintenanceMargin: 10,
      accountValue: Infinity,
      maintenanceFraction: 0.01,
    },
    {
      name: 'degenerate denominator',
      maintenanceMargin: 1000,
      accountValue: 10000,
      maintenanceFraction: 1,
    },
  ])(
    'does not label $name as a covered long',
    ({ maintenanceMargin, accountValue, maintenanceFraction }) => {
      expect(
        previewLighterPositionModify({
          ...add,
          geometry: classifyPositionModify(add),
          heldInitialMarginPercent: 10,
          market: { maintenanceFraction, minInitialFraction: 0.02 },
          crossAccount: { maintenanceMargin, accountValue },
        }),
      ).toMatchObject({
        resulting: {
          margin: { available: true, value: 200 },
          liquidationPrice: { available: false, reason: 'missing_inputs' },
        },
      });
    },
  );
});
