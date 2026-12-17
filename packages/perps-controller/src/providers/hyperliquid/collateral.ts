import type { AccountSupportContext } from './session.js';

export type Hip3TransferInfo = {
  amount: number;
  sourceDex: string;
};

export type Hip3TransferContext = {
  accountContext: AccountSupportContext;
  dexName: string;
  transferInfo: Hip3TransferInfo;
};

export type HandleHip3PreOrderParams = {
  accountContext: AccountSupportContext;
  dexName: string;
  symbol: string;
  orderPrice: number;
  positionSize: number;
  leverage: number;
  isBuy: boolean;
  maxLeverage: number;
};

export type HandleHip3PreOrderResult = {
  transferInfo: Hip3TransferInfo | null;
};
