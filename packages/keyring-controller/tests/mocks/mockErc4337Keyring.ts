import type { Hex } from '@metamask/byte-utils';
import type { EthKeyring } from '@metamask/keyring-internal-api';
import type { Json } from '@metamask/type-utils';
import type { Mock } from 'vitest';
import { vi } from 'vitest';

export class MockErc4337Keyring implements EthKeyring {
  static type = 'ERC-4337 Keyring';

  public type = MockErc4337Keyring.type;

  async serialize(): Promise<Json> {
    return {};
  }

  async deserialize(): Promise<void> {
    // Empty
  }

  async getAccounts(): Promise<Hex[]> {
    return [];
  }

  async addAccounts(_: number): Promise<Hex[]> {
    return [];
  }

  prepareUserOperation: Mock = vi.fn();

  patchUserOperation: Mock = vi.fn();

  signUserOperation: Mock = vi.fn();
}
