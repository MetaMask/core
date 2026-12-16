import type { PublicInterface } from '@metamask/type-utils';

import type { MultichainNetworkService } from './MultichainNetworkService.js';

/**
 * A service object which is responsible for fetching network activity data.
 */
export type AbstractMultichainNetworkService =
  PublicInterface<MultichainNetworkService>;
